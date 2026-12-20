import type { ZAdminMaintenanceTask } from '@liteuni/litekeep-core'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { AdminMaintenanceQueue, EmbeddingsQueue, SearchIndexingQueue } from '@liteuni/litekeep-core'
import { bookmarks, users } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { asc, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPurgeBookmarksOverQuotaTask } from './purgeBookmarksOverQuota'

const mocks = await vi.hoisted(async () => {
  // Prevent @liteuni/litekeep-db/drizzle from opening a stray ./db.db at module load
  ;(globalThis as { __litekeepSqlite?: unknown }).__litekeepSqlite ??= {}
  const { getInMemoryDB } = await import('@liteuni/litekeep-db/drizzle')
  return {
    db: getInMemoryDB(true),
    adminMaintenanceEnqueue: vi.fn(async (): Promise<string | undefined> => undefined),
    searchIndexingEnqueue: vi.fn(async (): Promise<string | undefined> => undefined),
    embeddingsEnqueue: vi.fn(async (): Promise<string | undefined> => undefined),
  }
})

vi.mock('@liteuni/litekeep-db', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-db')>()),
  db: mocks.db,
}))

const db = mocks.db

function buildJob(
  task: ZAdminMaintenanceTask,
  abortSignal = new AbortController().signal,
): DequeuedJob<ZAdminMaintenanceTask> {
  return { id: 'job', data: task, priority: 0, runNumber: 0, abortSignal }
}

async function createUserWithBookmarks(bookmarkQuota: number | null, numBookmarks: number) {
  const [user] = await db
    .insert(users)
    .values({
      name: 'Test',
      email: `${crypto.randomUUID()}@test.com`,
      bookmarkQuota,
    })
    .returning()
  const base = new Date('2026-01-01T00:00:00.000Z').getTime()
  const created =
    numBookmarks > 0
      ? await db
          .insert(bookmarks)
          .values(
            Array.from({ length: numBookmarks }, (_, i): typeof bookmarks.$inferInsert => ({
              userId: user.id,
              type: BookmarkTypes.TEXT,
              title: `bookmark-${i}`,
              createdAt: new Date(base + i * 1000),
            })),
          )
          .returning()
      : []
  return { user, bookmarkIds: created.map(b => b.id) }
}

async function remainingBookmarkIds(userId: string) {
  const rows = await db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(eq(bookmarks.userId, userId))
    .orderBy(asc(bookmarks.createdAt))
  return rows.map(r => r.id)
}

const fastOpts = {
  batchSize: 2,
  interBatchPauseMs: 0,
  runTimeBudgetMs: 60_000,
}

describe('purge_bookmarks_over_quota', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(AdminMaintenanceQueue, 'enqueue').mockImplementation(mocks.adminMaintenanceEnqueue)
    vi.spyOn(SearchIndexingQueue, 'enqueue').mockImplementation(mocks.searchIndexingEnqueue)
    vi.spyOn(EmbeddingsQueue, 'enqueue').mockImplementation(mocks.embeddingsEnqueue)
  })

  it('deletes the oldest bookmarks until the user is within quota', async () => {
    const { user, bookmarkIds } = await createUserWithBookmarks(3, 8)
    const task = {
      type: 'purge_bookmarks_over_quota' as const,
      args: { userId: user.id },
    }

    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, fastOpts)

    expect(await remainingBookmarkIds(user.id)).toEqual(bookmarkIds.slice(5))
    expect(mocks.searchIndexingEnqueue).toHaveBeenCalledTimes(5)
    expect(mocks.embeddingsEnqueue).toHaveBeenCalledTimes(5)
    expect(mocks.adminMaintenanceEnqueue).not.toHaveBeenCalled()
  })

  it("doesn't touch other users' bookmarks", async () => {
    const { user } = await createUserWithBookmarks(1, 3)
    const other = await createUserWithBookmarks(1, 3)
    const task = {
      type: 'purge_bookmarks_over_quota' as const,
      args: { userId: user.id },
    }

    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, fastOpts)

    expect(await remainingBookmarkIds(user.id)).toHaveLength(1)
    expect(await remainingBookmarkIds(other.user.id)).toEqual(other.bookmarkIds)
  })

  it('is a no-op for users without a quota or within quota', async () => {
    const unlimited = await createUserWithBookmarks(null, 3)
    const within = await createUserWithBookmarks(5, 3)

    for (const { user } of [unlimited, within]) {
      const task = {
        type: 'purge_bookmarks_over_quota' as const,
        args: { userId: user.id },
      }
      await runPurgeBookmarksOverQuotaTask(buildJob(task), task, fastOpts)
      expect(await remainingBookmarkIds(user.id)).toHaveLength(3)
    }
    expect(mocks.searchIndexingEnqueue).not.toHaveBeenCalled()
  })

  it('is a no-op for a missing user', async () => {
    const task = {
      type: 'purge_bookmarks_over_quota' as const,
      args: { userId: 'does-not-exist' },
    }
    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, fastOpts)
    expect(mocks.adminMaintenanceEnqueue).not.toHaveBeenCalled()
  })

  it('yields by enqueueing a continuation once the time budget is spent', async () => {
    const { user, bookmarkIds } = await createUserWithBookmarks(1, 6)
    const task = {
      type: 'purge_bookmarks_over_quota' as const,
      args: { userId: user.id },
    }

    // With a zero budget, every run deletes exactly one batch then yields.
    const opts = { ...fastOpts, runTimeBudgetMs: 0 }

    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, opts)
    expect(await remainingBookmarkIds(user.id)).toEqual(bookmarkIds.slice(2))
    expect(mocks.adminMaintenanceEnqueue).toHaveBeenCalledTimes(1)
    expect(mocks.adminMaintenanceEnqueue).toHaveBeenLastCalledWith(task)

    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, opts)
    expect(await remainingBookmarkIds(user.id)).toEqual(bookmarkIds.slice(4))
    expect(mocks.adminMaintenanceEnqueue).toHaveBeenCalledTimes(2)

    // The last bookmark over quota fits in the final batch, so no more
    // continuations are enqueued.
    await runPurgeBookmarksOverQuotaTask(buildJob(task), task, opts)
    expect(await remainingBookmarkIds(user.id)).toEqual(bookmarkIds.slice(5))
    expect(mocks.adminMaintenanceEnqueue).toHaveBeenCalledTimes(2)
  })

  it('stops when the job is aborted', async () => {
    const { user } = await createUserWithBookmarks(1, 6)
    const task = {
      type: 'purge_bookmarks_over_quota' as const,
      args: { userId: user.id },
    }
    const controller = new AbortController()
    controller.abort()

    await runPurgeBookmarksOverQuotaTask(buildJob(task, controller.signal), task, fastOpts)

    expect(await remainingBookmarkIds(user.id)).toHaveLength(6)
    expect(mocks.adminMaintenanceEnqueue).not.toHaveBeenCalled()
  })
})
