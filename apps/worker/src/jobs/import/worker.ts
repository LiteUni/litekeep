import type { AuthedContext } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  bookmarksService,
  buildImpersonatingAuthedContext,
  ImportBatchQueue,
  ImportSessionsService,
  isAppError,
  listsService,
} from '@liteuni/litekeep-core'
import { bookmarkLinks, bookmarks, importSessions, importStagingBookmarks } from '@liteuni/litekeep-db/schema'
import logger from '@liteuni/litekeep-shared/logger'
import { BookmarkTypes, MAX_BOOKMARK_TITLE_LENGTH } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm'
import { selectNextImportBatch } from './batch-selection'

const maxInFlight = 50
const batchSize = 5
const staleThresholdMs = 60 * 60 * 1000
const archiveAfterMs = 30 * 24 * 60 * 60 * 1000

/** Archives completed import sessions older than 30 days */
export async function archiveCompletedImportSessions(db: DB): Promise<number> {
  return new ImportSessionsService(db).archiveCompletedSystem(new Date(Date.now() - archiveAfterMs)).catch(error => {
    logger.error(`[import] Error archiving completed sessions: ${getSafeErrorMessage(error)}`)
    return 0
  })
}

function getSafeErrorMessage(error: unknown): string {
  if (isAppError(error) && error.code !== 'INTERNAL_SERVER_ERROR') {
    return error.message
  }
  if (error instanceof Error) {
    const safeMessages = ['URL is required for link bookmarks', 'Content is required for text bookmarks']
    if (safeMessages.includes(error.message)) {
      return error.message
    }
  }
  return 'An unexpected error occurred while processing the bookmark'
}

async function countPendingItems(db: DB): Promise<number> {
  const res = await db
    .select({ count: count() })
    .from(importStagingBookmarks)
    .innerJoin(importSessions, eq(importStagingBookmarks.importSessionId, importSessions.id))
    .where(and(eq(importStagingBookmarks.status, 'pending'), inArray(importSessions.status, ['pending', 'running'])))
  return res[0]?.count ?? 0
}

async function getAvailableCapacity(db: DB): Promise<number> {
  const processingCount = await db
    .select({ count: count() })
    .from(importStagingBookmarks)
    .where(
      and(
        eq(importStagingBookmarks.status, 'processing'),
        gt(importStagingBookmarks.processingStartedAt, new Date(Date.now() - staleThresholdMs)),
      ),
    )
  return maxInFlight - (processingCount[0]?.count ?? 0)
}

async function resetStaleProcessingItems(db: DB): Promise<number> {
  const staleItems = await db
    .select({ id: importStagingBookmarks.id })
    .from(importStagingBookmarks)
    .where(
      and(
        eq(importStagingBookmarks.status, 'processing'),
        lt(importStagingBookmarks.processingStartedAt, new Date(Date.now() - staleThresholdMs)),
        isNull(importStagingBookmarks.resultBookmarkId),
      ),
    )
  if (staleItems.length === 0) {
    return 0
  }
  await db
    .update(importStagingBookmarks)
    .set({ status: 'pending', processingStartedAt: null })
    .where(
      inArray(
        importStagingBookmarks.id,
        staleItems.map(item => item.id),
      ),
    )
  return staleItems.length
}

async function checkAndCompleteEmptySessions(db: DB, sessionIds: string[]): Promise<void> {
  for (const sessionId of sessionIds) {
    const remaining = await db
      .select({ count: count() })
      .from(importStagingBookmarks)
      .where(
        and(
          eq(importStagingBookmarks.importSessionId, sessionId),
          inArray(importStagingBookmarks.status, ['pending', 'processing']),
        ),
      )
    if (remaining[0]?.count === 0) {
      await db
        .update(importSessions)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(importSessions.id, sessionId))
    }
  }
}

async function checkAndCompleteProcessingItems(db: DB): Promise<void> {
  const completedItems = await db
    .select({
      id: importStagingBookmarks.id,
      importSessionId: importStagingBookmarks.importSessionId,
      crawlStatus: bookmarkLinks.crawlStatus,
      taggingStatus: bookmarks.taggingStatus,
    })
    .from(importStagingBookmarks)
    .leftJoin(bookmarks, eq(bookmarks.id, importStagingBookmarks.resultBookmarkId))
    .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, importStagingBookmarks.resultBookmarkId))
    .where(
      and(
        eq(importStagingBookmarks.status, 'processing'),
        isNotNull(importStagingBookmarks.resultBookmarkId),
        or(
          isNull(bookmarkLinks.crawlStatus),
          eq(bookmarkLinks.crawlStatus, 'success'),
          eq(bookmarkLinks.crawlStatus, 'failure'),
        ),
        or(
          isNull(bookmarks.taggingStatus),
          eq(bookmarks.taggingStatus, 'success'),
          eq(bookmarks.taggingStatus, 'failure'),
        ),
      ),
    )
  if (completedItems.length === 0) {
    return
  }

  const succeededIds = completedItems
    .filter(item => item.crawlStatus !== 'failure' && item.taggingStatus !== 'failure')
    .map(item => item.id)
  if (succeededIds.length > 0) {
    await db
      .update(importStagingBookmarks)
      .set({ status: 'completed', completedAt: new Date() })
      .where(inArray(importStagingBookmarks.id, succeededIds))
  }

  const failedItems = completedItems.filter(item => item.crawlStatus === 'failure' || item.taggingStatus === 'failure')
  for (const item of failedItems) {
    await db
      .update(importStagingBookmarks)
      .set({
        status: 'failed',
        result: 'rejected',
        resultReason: item.crawlStatus === 'failure' ? 'Crawl failed' : 'Tagging failed',
        completedAt: new Date(),
      })
      .where(eq(importStagingBookmarks.id, item.id))
  }

  await checkAndCompleteEmptySessions(db, [...new Set(completedItems.map(item => item.importSessionId))])
}

async function attachBookmarkToLists(
  ctx: AuthedContext,
  session: typeof importSessions.$inferSelect,
  staged: typeof importStagingBookmarks.$inferSelect,
  bookmarkId: string,
): Promise<void> {
  const listIds = new Set<string>()
  if (session.rootListId !== null && session.rootListId.length > 0) {
    listIds.add(session.rootListId)
  }
  for (const listId of staged.listIds ?? []) {
    listIds.add(listId)
  }
  for (const listId of listIds) {
    await listsService.addToList(ctx, { listId, bookmarkId }).catch(error => {
      logger.warn(`[import] Failed to add bookmark ${bookmarkId} to list ${listId}: ${getSafeErrorMessage(error)}`)
    })
  }
}

async function processOneStagedBookmark(
  env: LitekeepEnv,
  db: DB,
  staged: typeof importStagingBookmarks.$inferSelect,
): Promise<void> {
  const session = await db.query.importSessions.findFirst({ where: eq(importSessions.id, staged.importSessionId) })
  if (!session || session.status === 'paused') {
    await db.update(importStagingBookmarks).set({ status: 'pending' }).where(eq(importStagingBookmarks.id, staged.id))
    return
  }

  try {
    const ctx = await buildImpersonatingAuthedContext(session.userId, db, env)
    type CreateBookmarkInput = Parameters<typeof bookmarksService.createBookmark>[1]
    const normalizedTitle = staged.title?.trim().substring(0, MAX_BOOKMARK_TITLE_LENGTH)
    const baseRequest: Partial<CreateBookmarkInput> = {
      title: normalizedTitle !== undefined && normalizedTitle.length > 0 ? normalizedTitle : undefined,
      note: staged.note ?? undefined,
      createdAt: staged.sourceAddedAt ?? undefined,
      crawlPriority: 'low',
      archived: staged.archived ?? false,
      source: 'import',
    }

    let request: CreateBookmarkInput
    if (staged.type === 'link') {
      if (staged.url === null || staged.url.length === 0) {
        throw new Error('URL is required for link bookmarks')
      }
      request = { ...baseRequest, type: BookmarkTypes.LINK, url: staged.url }
    } else if (staged.type === 'text') {
      if (staged.content === null || staged.content.length === 0) {
        throw new Error('Content is required for text bookmarks')
      }
      request = { ...baseRequest, type: BookmarkTypes.TEXT, text: staged.content }
    } else {
      await db
        .update(importStagingBookmarks)
        .set({
          status: 'failed',
          result: 'rejected',
          resultReason: 'Asset bookmarks not yet supported',
          completedAt: new Date(),
        })
        .where(eq(importStagingBookmarks.id, staged.id))
      await db
        .update(importSessions)
        .set({ lastProcessedAt: new Date() })
        .where(eq(importSessions.id, staged.importSessionId))
      return
    }

    const result = await bookmarksService.createBookmark(ctx, request)
    if (staged.tags && staged.tags.length > 0) {
      await bookmarksService.updateTags(ctx, {
        bookmarkId: result.id,
        attach: staged.tags.map(tagName => ({ tagName })),
        detach: [],
      })
    }

    if (result.alreadyExists) {
      await db
        .update(importStagingBookmarks)
        .set({
          status: 'completed',
          result: 'skipped_duplicate',
          resultReason: 'URL already exists',
          resultBookmarkId: result.id,
          completedAt: new Date(),
        })
        .where(eq(importStagingBookmarks.id, staged.id))
    } else {
      await db
        .update(importStagingBookmarks)
        .set({ result: 'accepted', resultBookmarkId: result.id })
        .where(eq(importStagingBookmarks.id, staged.id))
    }

    await attachBookmarkToLists(ctx, session, staged, result.id)
    await db
      .update(importSessions)
      .set({ lastProcessedAt: new Date() })
      .where(eq(importSessions.id, staged.importSessionId))
  } catch (error) {
    await db
      .update(importStagingBookmarks)
      .set({
        status: 'failed',
        result: 'rejected',
        resultReason: getSafeErrorMessage(error),
        completedAt: new Date(),
      })
      .where(eq(importStagingBookmarks.id, staged.id))
    await db
      .update(importSessions)
      .set({ lastProcessedAt: new Date() })
      .where(eq(importSessions.id, staged.importSessionId))
  }
}

/** Processes one stateless import staging batch, resets stale items, and re-enqueues if more remain */
export async function processImportStagingBatch(
  env: LitekeepEnv,
  db: DB,
): Promise<{ processed: number; reset: number; archived: number; reEnqueued: boolean }> {
  const activeSession = await db
    .select({ id: importSessions.id })
    .from(importSessions)
    .where(inArray(importSessions.status, ['pending', 'running']))
    .limit(1)
  if (activeSession.length === 0) {
    return { processed: 0, reset: 0, archived: 0, reEnqueued: false }
  }

  const reset = await resetStaleProcessingItems(db)
  await checkAndCompleteProcessingItems(db)

  const pendingCount = await countPendingItems(db)
  if (pendingCount === 0) {
    const idleSessions = await db
      .select({ id: importSessions.id })
      .from(importSessions)
      .where(inArray(importSessions.status, ['pending', 'running']))
    await checkAndCompleteEmptySessions(
      db,
      idleSessions.map(s => s.id),
    )
    return { processed: 0, reset, archived: 0, reEnqueued: false }
  }

  const availableCapacity = await getAvailableCapacity(db)
  if (availableCapacity <= 0) {
    return { processed: 0, reset, archived: 0, reEnqueued: false }
  }

  const candidateIds = await selectNextImportBatch(db, Math.min(batchSize, availableCapacity))
  if (candidateIds.length === 0) {
    return { processed: 0, reset, archived: 0, reEnqueued: false }
  }

  const batch = await db
    .update(importStagingBookmarks)
    .set({ status: 'processing', processingStartedAt: new Date() })
    .where(and(eq(importStagingBookmarks.status, 'pending'), inArray(importStagingBookmarks.id, candidateIds)))
    .returning()

  if (batch.length === 0) {
    return { processed: 0, reset, archived: 0, reEnqueued: false }
  }

  const sessionIds = [...new Set(batch.map(item => item.importSessionId))]
  await db
    .update(importSessions)
    .set({ status: 'running' })
    .where(and(inArray(importSessions.id, sessionIds), eq(importSessions.status, 'pending')))

  await Promise.allSettled(batch.map(async staged => processOneStagedBookmark(env, db, staged)))
  await checkAndCompleteEmptySessions(db, sessionIds)

  const remainingPending = await countPendingItems(db)
  const reEnqueued = remainingPending > 0
  if (reEnqueued) {
    await ImportBatchQueue.enqueue(env, {})
  }

  return { processed: batch.length, reset, archived: 0, reEnqueued }
}
