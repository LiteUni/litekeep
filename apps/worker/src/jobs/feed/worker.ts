import type { ZFeedRequestSchema } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  bookmarksService,
  buildImpersonatingAuthedContext,
  FeedQueue,
  isAppError,
  QuotaService,
} from '@liteuni/litekeep-core'
import { rssFeedImportsTable, rssFeedsTable, users } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { and, eq, inArray } from 'drizzle-orm'
import { ZodError } from 'zod'
import { readBodyWithLimit, safeFetch } from '../network'
import { parseFeedItems } from './feed-parser'

const textDecoder = new TextDecoder()

function getFeedMinuteOffset(feedId: string): number {
  let hash = 0
  for (let i = 0; i < feedId.length; i++) {
    hash = (hash << 5) - hash + feedId.charCodeAt(i)
    hash = hash & hash
  }
  return Math.abs(hash) % 60
}

function getErrorMessage(error: unknown): string {
  if (isAppError(error)) {
    if (error.cause instanceof ZodError) {
      const validationMessage = error.cause.issues
        .map(issue => {
          const path = issue.path.join('.')
          return path ? `${path}: ${issue.message}` : issue.message
        })
        .join('; ')
      return `${error.code}: ${validationMessage}`
    }
    return `${error.code}: ${error.message}`
  }
  return error instanceof Error ? error.message : String(error)
}

export async function scheduleFeedRefreshJobs(env: LitekeepEnv, db: DB, now: Date = new Date()): Promise<number> {
  const feeds = await db
    .select({ id: rssFeedsTable.id, userId: rssFeedsTable.userId, bookmarkQuota: users.bookmarkQuota })
    .from(rssFeedsTable)
    .innerJoin(users, eq(users.id, rssFeedsTable.userId))
    .where(eq(rssFeedsTable.enabled, true))

  const currentHour = new Date(now)
  currentHour.setUTCMinutes(0, 0, 0)
  const hourlyWindow = currentHour.toISOString()
  const currentMinute = now.getUTCMinutes()
  const userHasQuota = new Map<string, boolean>()
  let scheduledCount = 0

  for (const feed of feeds) {
    let hasQuota = feed.bookmarkQuota === null ? true : userHasQuota.get(feed.userId)
    if (hasQuota === undefined) {
      hasQuota = (await QuotaService.canCreateBookmark(db, feed.userId, env)).result
      userHasQuota.set(feed.userId, hasQuota)
    }
    if (!hasQuota) {
      continue
    }

    let delayMinutes = getFeedMinuteOffset(feed.id) - currentMinute
    if (delayMinutes < 0) {
      delayMinutes += 60
    }
    await FeedQueue.enqueue(
      env,
      { feedId: feed.id },
      { idempotencyKey: `${feed.id}-${hourlyWindow}`, groupId: feed.userId, delayMs: delayMinutes * 60 * 1000 },
    )
    scheduledCount++
  }

  return scheduledCount
}

export async function runFeedJob(env: LitekeepEnv, db: DB, payload: ZFeedRequestSchema): Promise<void> {
  const feed = await db.query.rssFeedsTable.findFirst({ where: eq(rssFeedsTable.id, payload.feedId) })
  if (!feed) {
    throw new Error(`[feed] Feed "${payload.feedId}" not found`)
  }

  try {
    const quotaResult = await QuotaService.canCreateBookmark(db, feed.userId, env)
    if (!quotaResult.result) {
      await db
        .update(rssFeedsTable)
        .set({ lastFetchedStatus: 'success', lastFetchedAt: new Date() })
        .where(eq(rssFeedsTable.id, feed.id))
      return
    }

    const maxBytes = getServerConfig(env).maxAssetSizeMb * 1024 * 1024
    const response = await safeFetch(feed.url, {
      env,
      signal: AbortSignal.timeout(10_000),
      headers: {
        'User-Agent': 'LiteKeep-RSS/1.0 (+https://github.com/LiteUni/litekeep)',
        Accept: 'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8',
      },
    })

    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)
      await db
        .update(rssFeedsTable)
        .set({ lastFetchedStatus: 'failure', lastFetchedAt: new Date() })
        .where(eq(rssFeedsTable.id, feed.id))
      return
    }

    const contentType = response.headers.get('content-type')
    if (contentType === null || !contentType.includes('xml')) {
      await response.body?.cancel().catch(() => undefined)
      await db
        .update(rssFeedsTable)
        .set({ lastFetchedStatus: 'failure', lastFetchedAt: new Date() })
        .where(eq(rssFeedsTable.id, feed.id))
      return
    }

    const xmlData = textDecoder.decode(await readBodyWithLimit(response, maxBytes))
    const feedItems = await parseFeedItems(xmlData)
    await db
      .update(rssFeedsTable)
      .set({ lastSuccessfulFetchAt: new Date(), lastFetchedStatus: 'success', lastFetchedAt: new Date() })
      .where(eq(rssFeedsTable.id, feed.id))

    const guids = feedItems.map(item => item.guid).filter((id): id is string => id !== undefined && id.length > 0)
    if (guids.length === 0) {
      return
    }

    const existingEntries = await db.query.rssFeedImportsTable.findMany({
      where: and(eq(rssFeedImportsTable.rssFeedId, feed.id), inArray(rssFeedImportsTable.entryId, guids)),
    })
    const existingIds = new Set(existingEntries.map(entry => entry.entryId))
    const newEntries = feedItems.filter(
      item =>
        item.guid !== undefined &&
        item.guid.length > 0 &&
        item.link !== undefined &&
        item.link.length > 0 &&
        !existingIds.has(item.guid),
    )
    if (newEntries.length === 0) {
      return
    }

    const authedCtx = await buildImpersonatingAuthedContext(feed.userId, db, env)
    const createdBookmarks = await Promise.allSettled(
      newEntries.map(async item =>
        bookmarksService.createBookmark(authedCtx, {
          type: BookmarkTypes.LINK,
          url: item.link!,
          title: item.title,
          source: 'rss',
        }),
      ),
    )

    if (feed.importTags) {
      await Promise.allSettled(
        newEntries.map(async (item, idx) => {
          const created = createdBookmarks[idx]
          if (created.status === 'fulfilled' && item.categories && item.categories.length > 0) {
            await bookmarksService
              .updateTags(authedCtx, {
                bookmarkId: created.value.id,
                attach: item.categories.map(tagName => ({ tagName })),
                detach: [],
              })
              .catch(error => {
                logger.warn(`[feed] Failed to attach tags to bookmark ${created.value.id}: ${getErrorMessage(error)}`)
              })
          }
        }),
      )
    }

    const importRows = newEntries.map((item, idx) => {
      const created = createdBookmarks[idx]
      return {
        entryId: item.guid!,
        bookmarkId: created.status === 'fulfilled' ? created.value.id : null,
        rssFeedId: feed.id,
      }
    })
    // D1 caps bound parameters at 100 per statement (3 columns per row -> max 30 rows per insert)
    for (let i = 0; i < importRows.length; i += 30) {
      await db
        .insert(rssFeedImportsTable)
        .values(importRows.slice(i, i + 30))
        .onConflictDoNothing()
    }
  } catch (error) {
    await db
      .update(rssFeedsTable)
      .set({ lastFetchedStatus: 'failure', lastFetchedAt: new Date() })
      .where(eq(rssFeedsTable.id, feed.id))
    throw error
  }
}
