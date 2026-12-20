import type { AuthedContext } from '../context/context'
import dns from 'node:dns'
import { assets, bookmarkAssets, bookmarkLinks, bookmarks, sessions, users } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'
import {
  resetPasswordSchema,
  updateUserSchema,
  zAdminCreateUserSchema,
  zAdminGetUserSchema,
  zAdminJobModifiedWithinSecondsSchema,
} from '@liteuni/litekeep-shared/schemas/admin'
import { getAdminApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { getSearchClient } from '@liteuni/litekeep-shared/search'
import { setUrlHostnameFromResolvedAddress } from '@liteuni/litekeep-shared/utils/url'
import { getVectorStoreClient } from '@liteuni/litekeep-shared/vector-store'
import { and, asc, count, eq, gt, gte, inArray, or, sum } from 'drizzle-orm'
import { z } from 'zod'
import { setUserPassword } from '../auth/passwords'
import { assertAdmin, assertApiKeyScope } from '../auth/scopes'
import { badRequest, notFound } from '../errors/app-error'
import {
  AdminMaintenanceQueue,
  AssetPreprocessingQueue,
  buildCrawlIdempotencyKey,
  EmbeddingsQueue,
  FeedQueue,
  LinkCrawlerQueue,
  LowPriorityCrawlerQueue,
  OpenAIQueue,
  queuePriority,
  SearchIndexingQueue,
  triggerSearchReindex,
  VideoWorkerQueue,
  WebhookQueue,
  zSystemAdminMaintenanceTaskSchema,
} from '../queues/queues'
import { Bookmark } from './bookmarks'
import { User } from './users'
import { parseInput } from './validation'

function modifiedWithin(modifiedWithinSeconds?: number) {
  return modifiedWithinSeconds === undefined
    ? undefined
    : gte(bookmarks.modifiedAt, new Date(Date.now() - modifiedWithinSeconds * 1000))
}

export const zRecrawlLinksInputSchema = z.object({
  crawlStatus: z.enum(['success', 'failure', 'pending', 'all']).default('all'),
  runInference: z.boolean().default(false),
  modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
})

export const zReindexAllBookmarksInputSchema = z
  .object({
    modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
  })
  .optional()

export const zRegenerateEmbeddingsInputSchema = z
  .object({
    status: z.enum(['failure', 'pending', 'all']).default('all'),
    modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
  })
  .optional()

export const zReprocessAssetsInputSchema = z
  .object({
    modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
  })
  .optional()

export const zReRunInferenceInputSchema = z.object({
  type: z.enum(['tag', 'summarize']),
  status: z.enum(['success', 'failure', 'pending', 'all']).default('all'),
  modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
})

export const zPurgeBookmarksOverQuotaInputSchema = z.object({
  userId: z.string(),
  dryRun: z.boolean().optional().default(false),
})

interface ConnectionStatus {
  configured: boolean
  connected: boolean
  pluginName?: string
  error?: string
}

function formatConnectionError(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
}

async function checkPluginConnection<T>(
  pluginType: (typeof PluginType)[keyof typeof PluginType],
  getClient: () => Promise<T | null>,
  probe: (client: T) => Promise<void>,
): Promise<ConnectionStatus> {
  const status: ConnectionStatus = { configured: false, connected: false }
  const pluginName = PluginManager.getPluginName(pluginType)
  if (pluginName !== null && pluginName.length > 0) {
    status.pluginName = pluginName
  }
  try {
    const client = await getClient()
    status.configured = client !== null
    if (client !== null) {
      await probe(client)
      status.connected = true
    }
  } catch (error) {
    status.configured = true
    status.error = formatConnectionError(error)
  }
  return status
}

async function checkSearchConnection(userId: string): Promise<ConnectionStatus> {
  return checkPluginConnection(PluginType.Search, getSearchClient, async client => {
    await client.search({ userId, query: '', limit: 1 })
  })
}

async function checkVectorStoreConnection(): Promise<ConnectionStatus> {
  return checkPluginConnection(PluginType.VectorStore, getVectorStoreClient, async client => {
    await client.getHealth()
  })
}

async function checkBrowserConnection(): Promise<ConnectionStatus> {
  const browserWebUrl = serverConfig.crawler.browserWebUrl
  const browserWebSocketUrl = serverConfig.crawler.browserWebSocketUrl
  const hasWebUrl = browserWebUrl !== undefined && browserWebUrl.length > 0
  const hasWsUrl = browserWebSocketUrl !== undefined && browserWebSocketUrl.length > 0
  const status: ConnectionStatus = {
    configured: hasWebUrl || hasWsUrl,
    connected: false,
  }
  if (hasWebUrl) {
    status.pluginName = 'Browserless/Chrome'
    try {
      const webUrl = new URL(browserWebUrl)
      const { address } = await dns.promises.lookup(webUrl.hostname)
      setUrlHostnameFromResolvedAddress(webUrl, address)
      webUrl.pathname = '/json/version'
      const response = await fetch(webUrl.toString(), { signal: AbortSignal.timeout(5000) })
      if (response.ok) {
        status.connected = true
      } else {
        status.error = `HTTP ${response.status}: ${response.statusText}`
      }
    } catch (error) {
      status.error = formatConnectionError(error)
    }
  } else if (hasWsUrl) {
    status.pluginName = 'WebSocket Browser'
    status.connected = true
    status.error = 'WebSocket URL configured (connection check not supported)'
  }
  return status
}

async function checkQueueConnection(): Promise<ConnectionStatus> {
  const status: ConnectionStatus = { configured: true, connected: false }
  const pluginName = PluginManager.getPluginName(PluginType.Queue)
  if (pluginName !== null && pluginName.length > 0) {
    status.pluginName = pluginName
  }
  try {
    await LinkCrawlerQueue.stats()
    status.connected = true
  } catch (error) {
    status.error = formatConnectionError(error)
  }
  return status
}

export const adminService = {
  async stats(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('system', 'read'))
    const [[{ value: numUsers }], [{ value: numBookmarks }]] = await Promise.all([
      ctx.db.select({ value: count() }).from(users),
      ctx.db.select({ value: count() }).from(bookmarks),
    ])

    return { numUsers, numBookmarks }
  },

  async backgroundJobsStats(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('jobs', 'read'))
    const [
      queuedCrawls,
      queuedLowPriorityCrawls,
      [{ value: pendingCrawls }],
      [{ value: failedCrawls }],
      queuedIndexing,
      queuedEmbeddings,
      [{ value: pendingEmbeddings }],
      [{ value: failedEmbeddings }],
      queuedInferences,
      [{ value: pendingInference }],
      [{ value: failedInference }],
      queuedAdminMaintenance,
      queuedVideo,
      queuedWebhook,
      queuedAssetPreprocessing,
      queuedFeed,
    ] = await Promise.all([
      LinkCrawlerQueue.stats(),
      LowPriorityCrawlerQueue.stats(),
      ctx.db.select({ value: count() }).from(bookmarkLinks).where(eq(bookmarkLinks.crawlStatus, 'pending')),
      ctx.db.select({ value: count() }).from(bookmarkLinks).where(eq(bookmarkLinks.crawlStatus, 'failure')),
      SearchIndexingQueue.stats(),
      EmbeddingsQueue.stats(),
      ctx.db.select({ value: count() }).from(bookmarks).where(eq(bookmarks.embeddingStatus, 'pending')),
      ctx.db.select({ value: count() }).from(bookmarks).where(eq(bookmarks.embeddingStatus, 'failure')),
      OpenAIQueue.stats(),
      ctx.db
        .select({ value: count() })
        .from(bookmarks)
        .where(or(eq(bookmarks.taggingStatus, 'pending'), eq(bookmarks.summarizationStatus, 'pending'))),
      ctx.db
        .select({ value: count() })
        .from(bookmarks)
        .where(or(eq(bookmarks.taggingStatus, 'failure'), eq(bookmarks.summarizationStatus, 'failure'))),
      AdminMaintenanceQueue.stats(),
      VideoWorkerQueue.stats(),
      WebhookQueue.stats(),
      AssetPreprocessingQueue.stats(),
      FeedQueue.stats(),
    ])

    return {
      crawlStats: {
        queued:
          queuedCrawls.pending +
          queuedCrawls.pending_retry +
          queuedLowPriorityCrawls.pending +
          queuedLowPriorityCrawls.pending_retry,
        pending: pendingCrawls,
        failed: failedCrawls,
      },
      inferenceStats: {
        queued: queuedInferences.pending + queuedInferences.pending_retry,
        pending: pendingInference,
        failed: failedInference,
      },
      indexingStats: {
        queued: queuedIndexing.pending + queuedIndexing.pending_retry,
      },
      embeddingsStats: {
        queued: queuedEmbeddings.pending + queuedEmbeddings.pending_retry,
        pending: pendingEmbeddings,
        failed: failedEmbeddings,
      },
      adminMaintenanceStats: {
        queued: queuedAdminMaintenance.pending + queuedAdminMaintenance.pending_retry,
      },
      videoStats: {
        queued: queuedVideo.pending + queuedVideo.pending_retry,
      },
      webhookStats: {
        queued: queuedWebhook.pending + queuedWebhook.pending_retry,
      },
      assetPreprocessingStats: {
        queued: queuedAssetPreprocessing.pending + queuedAssetPreprocessing.pending_retry,
      },
      feedStats: {
        queued: queuedFeed.pending + queuedFeed.pending_retry,
      },
    }
  },

  async recrawlLinks(ctx: AuthedContext, rawInput: z.input<typeof zRecrawlLinksInputSchema>): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zRecrawlLinksInputSchema, rawInput)
    const bookmarkIds = await ctx.db
      .select({ id: bookmarkLinks.id })
      .from(bookmarkLinks)
      .innerJoin(bookmarks, eq(bookmarkLinks.id, bookmarks.id))
      .where(
        and(
          input.crawlStatus === 'all' ? undefined : eq(bookmarkLinks.crawlStatus, input.crawlStatus),
          modifiedWithin(input.modifiedWithinSeconds),
        ),
      )

    await Promise.all(
      bookmarkIds.map(async b => {
        const payload = {
          bookmarkId: b.id,
          runInference: input.runInference,
        }
        return LowPriorityCrawlerQueue.enqueue(payload, {
          priority: queuePriority.low,
          idempotencyKey: buildCrawlIdempotencyKey(payload),
        })
      }),
    )
  },

  async reindexAllBookmarks(
    ctx: AuthedContext,
    rawInput?: z.input<typeof zReindexAllBookmarksInputSchema>,
  ): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zReindexAllBookmarksInputSchema, rawInput)

    if (input?.modifiedWithinSeconds === undefined) {
      const searchIdx = await getSearchClient()
      await searchIdx?.clearIndex()
    }
    const bookmarkIds = await ctx.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(modifiedWithin(input?.modifiedWithinSeconds))

    await Promise.all(bookmarkIds.map(async b => triggerSearchReindex(b.id, { priority: queuePriority.low })))
  },

  async regenerateAllBookmarkEmbeddings(
    ctx: AuthedContext,
    rawInput?: z.input<typeof zRegenerateEmbeddingsInputSchema>,
  ): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zRegenerateEmbeddingsInputSchema, rawInput)
    const status = input?.status ?? 'all'
    const modifiedAtFilter = modifiedWithin(input?.modifiedWithinSeconds)

    if (status === 'all' && input?.modifiedWithinSeconds === undefined) {
      const vectorStore = await getVectorStoreClient()
      await vectorStore?.clearIndex()
    }

    const pageSize = 1000
    let cursor: string | undefined
    for (;;) {
      const page = await ctx.db
        .select({ id: bookmarks.id })
        .from(bookmarks)
        .where(
          and(
            status === 'all' ? undefined : eq(bookmarks.embeddingStatus, status),
            modifiedAtFilter,
            cursor !== undefined ? gt(bookmarks.id, cursor) : undefined,
          ),
        )
        .orderBy(asc(bookmarks.id))
        .limit(pageSize)

      if (page.length === 0) {
        break
      }

      const ids = page.map(b => b.id)
      if (status !== 'pending') {
        await ctx.db.update(bookmarks).set({ embeddingStatus: 'pending' }).where(inArray(bookmarks.id, ids))
      }

      await Promise.all(
        ids.map(async id =>
          EmbeddingsQueue.enqueue(
            {
              bookmarkId: id,
              type: 'embed',
              force: true,
              runTaggingOnComplete: false,
            },
            { priority: queuePriority.low, groupId: 'admin' },
          ),
        ),
      )

      cursor = ids[ids.length - 1]
      if (page.length < pageSize) {
        break
      }
    }
  },

  async reprocessAssetsFixMode(
    ctx: AuthedContext,
    rawInput?: z.input<typeof zReprocessAssetsInputSchema>,
  ): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zReprocessAssetsInputSchema, rawInput)
    const bookmarkIds = await ctx.db
      .select({ id: bookmarkAssets.id })
      .from(bookmarkAssets)
      .innerJoin(bookmarks, eq(bookmarkAssets.id, bookmarks.id))
      .where(modifiedWithin(input?.modifiedWithinSeconds))

    await Promise.all(
      bookmarkIds.map(async b =>
        AssetPreprocessingQueue.enqueue({ bookmarkId: b.id, fixMode: true }, { priority: queuePriority.low }),
      ),
    )
  },

  async reRunInferenceOnAllBookmarks(
    ctx: AuthedContext,
    rawInput: z.input<typeof zReRunInferenceInputSchema>,
  ): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zReRunInferenceInputSchema, rawInput)
    const statusFilter =
      input.status === 'all'
        ? undefined
        : eq(input.type === 'tag' ? bookmarks.taggingStatus : bookmarks.summarizationStatus, input.status)
    const bookmarkIds = await ctx.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(and(statusFilter, modifiedWithin(input.modifiedWithinSeconds)))

    await Promise.all(
      bookmarkIds.map(async b =>
        OpenAIQueue.enqueue({ bookmarkId: b.id, type: input.type }, { priority: queuePriority.low }),
      ),
    )
  },

  async runAdminMaintenanceTask(
    ctx: AuthedContext,
    rawInput: z.input<typeof zSystemAdminMaintenanceTaskSchema>,
  ): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('jobs', 'readwrite'))
    const input = parseInput(zSystemAdminMaintenanceTaskSchema, rawInput)
    await AdminMaintenanceQueue.enqueue(input)
  },

  async userStats(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'read'))
    const [userIds, bookmarkStats, assetStats] = await Promise.all([
      ctx.db.select({ id: users.id }).from(users),
      ctx.db.select({ id: bookmarks.userId, value: count() }).from(bookmarks).groupBy(bookmarks.userId),
      ctx.db
        .select({ id: assets.userId, value: sum(assets.size) })
        .from(assets)
        .groupBy(assets.userId),
    ])

    const results: Record<string, { numBookmarks: number; assetSizes: number }> = {}
    for (const user of userIds) {
      results[user.id] = { numBookmarks: 0, assetSizes: 0 }
    }
    for (const stat of bookmarkStats) {
      results[stat.id].numBookmarks = stat.value
    }
    for (const stat of assetStats) {
      results[stat.id].assetSizes = Number.parseInt(stat.value ?? '0', 10)
    }

    return results
  },

  async listUsers(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'read'))
    const all = await User.getAll(ctx)
    return { users: all.map(u => u.asAdminUser()) }
  },

  async getUser(ctx: AuthedContext, rawInput: z.input<typeof zAdminGetUserSchema>) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'read'))
    const input = parseInput(zAdminGetUserSchema, rawInput)
    const user = await ctx.db.query.users.findFirst({
      columns: {
        id: true,
        name: true,
        email: true,
        role: true,
        bookmarkQuota: true,
        storageQuota: true,
      },
      where: 'id' in input ? eq(users.id, input.id) : eq(users.email, input.email),
    })
    if (!user) {
      throw notFound('User not found')
    }
    return user
  },

  async createUser(ctx: AuthedContext, rawInput: z.input<typeof zAdminCreateUserSchema>) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    const input = parseInput(zAdminCreateUserSchema, rawInput)
    const created = await User.createRaw(ctx.db, {
      name: input.name,
      email: input.email,
      password: input.password,
      role: input.role,
      emailVerified: true,
    })
    return {
      id: created.id,
      name: created.name,
      email: created.email,
      role: created.role,
    }
  },

  async updateUser(ctx: AuthedContext, rawInput: z.input<typeof updateUserSchema>): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    const input = parseInput(updateUserSchema, rawInput)
    if (ctx.user.id === input.userId) {
      throw badRequest('Cannot update own user')
    }

    const updateData: Partial<typeof users.$inferInsert> = {}
    if (input.role !== undefined) {
      updateData.role = input.role
    }
    if (input.bookmarkQuota !== undefined) {
      updateData.bookmarkQuota = input.bookmarkQuota
    }
    if (input.storageQuota !== undefined) {
      updateData.storageQuota = input.storageQuota
    }
    if (input.browserCrawlingEnabled !== undefined) {
      updateData.browserCrawlingEnabled = input.browserCrawlingEnabled
    }

    if (Object.keys(updateData).length === 0) {
      throw badRequest('No fields to update')
    }

    const result = await ctx.db
      .update(users)
      .set(updateData)
      .where(eq(users.id, input.userId))
      .returning({ id: users.id })

    if (result.length === 0) {
      throw notFound('User not found')
    }
  },

  async deleteUser(ctx: AuthedContext, rawInput: { userId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    if (rawInput.userId === ctx.user.id) {
      throw badRequest('Cannot delete own account as an admin')
    }
    await User.deleteAsAdmin(ctx, rawInput.userId)
  },

  async resetPassword(ctx: AuthedContext, rawInput: z.input<typeof resetPasswordSchema>): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    const input = parseInput(resetPasswordSchema, rawInput)
    if (ctx.user.id === input.userId) {
      throw badRequest('Cannot reset own password')
    }
    const user = await ctx.db.query.users.findFirst({
      columns: { id: true },
      where: eq(users.id, input.userId),
    })
    if (!user) {
      throw notFound('User not found')
    }
    await setUserPassword(ctx.db, user.id, input.newPassword)
    await ctx.db.delete(sessions).where(eq(sessions.userId, user.id))
  },

  async purgeBookmarksOverQuota(ctx: AuthedContext, rawInput: z.input<typeof zPurgeBookmarksOverQuotaInputSchema>) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    const input = parseInput(zPurgeBookmarksOverQuotaInputSchema, rawInput)
    const user = await ctx.db.query.users.findFirst({
      where: eq(users.id, input.userId),
      columns: { bookmarkQuota: true },
    })
    if (!user) {
      throw notFound('User not found')
    }
    if (user.bookmarkQuota === null) {
      throw badRequest("User doesn't have a bookmark quota")
    }
    const [{ numBookmarks }] = await ctx.db
      .select({ numBookmarks: count() })
      .from(bookmarks)
      .where(eq(bookmarks.userId, input.userId))
    const numBookmarksToDelete = Math.max(0, numBookmarks - user.bookmarkQuota)

    const enqueued = !input.dryRun && numBookmarksToDelete > 0
    if (enqueued) {
      await AdminMaintenanceQueue.enqueue({
        type: 'purge_bookmarks_over_quota',
        args: { userId: input.userId },
      })
    }
    return {
      numBookmarks,
      bookmarkQuota: user.bookmarkQuota,
      numBookmarksToDelete,
      enqueued,
    }
  },

  getAdminNotices(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('system', 'read'))
    return {}
  },

  async checkConnections(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('system', 'read'))

    const [searchEngine, vectorStore, browser, queue] = await Promise.all([
      checkSearchConnection(ctx.user.id),
      checkVectorStoreConnection(),
      checkBrowserConnection(),
      checkQueueConnection(),
    ])

    return { searchEngine, browser, queue, vectorStore }
  },

  async getBookmarkDebugInfo(ctx: AuthedContext, rawInput: { bookmarkId: string }) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'read'))
    logger.info(`[admin] Admin ${ctx.user.id} accessed debug info for bookmark ${rawInput.bookmarkId}`)
    return Bookmark.buildDebugInfo(ctx, rawInput.bookmarkId)
  },

  async adminRecrawlBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, rawInput.bookmarkId),
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    if (bookmark.type !== BookmarkTypes.LINK) {
      throw badRequest('Only link bookmarks can be recrawled')
    }
    const payload = { bookmarkId: rawInput.bookmarkId }
    await LowPriorityCrawlerQueue.enqueue(payload, {
      priority: queuePriority.low,
      groupId: 'admin',
      idempotencyKey: buildCrawlIdempotencyKey(payload),
    })
  },

  async adminReindexBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, rawInput.bookmarkId),
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    await triggerSearchReindex(rawInput.bookmarkId, {
      priority: queuePriority.low,
      groupId: 'admin',
    })
  },

  async adminRegenerateBookmarkEmbedding(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, rawInput.bookmarkId),
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    await ctx.db.update(bookmarks).set({ embeddingStatus: 'pending' }).where(eq(bookmarks.id, rawInput.bookmarkId))

    await EmbeddingsQueue.enqueue(
      {
        bookmarkId: rawInput.bookmarkId,
        type: 'embed',
        force: true,
        runTaggingOnComplete: false,
      },
      { priority: queuePriority.low, groupId: 'admin' },
    )
  },

  async adminRetagBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, rawInput.bookmarkId),
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    await OpenAIQueue.enqueue(
      { bookmarkId: rawInput.bookmarkId, type: 'tag' },
      { priority: queuePriority.low, groupId: 'admin' },
    )
  },

  async adminResummarizeBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('bookmarks', 'readwrite'))
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, rawInput.bookmarkId),
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    if (bookmark.type !== BookmarkTypes.LINK) {
      throw badRequest('Only link bookmarks can be summarized')
    }
    await OpenAIQueue.enqueue(
      { bookmarkId: rawInput.bookmarkId, type: 'summarize' },
      { priority: queuePriority.low, groupId: 'admin' },
    )
  },
}
