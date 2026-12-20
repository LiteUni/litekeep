import type { Actor, Authorized } from '../auth/actor'
import type { AuthedContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type {
  ZCreateImportSessionRequest,
  ZImportSessionBookmarkStatus,
  ZImportSessionWithStats,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import { importSessionBookmarks, importSessions, importStagingBookmarks } from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { MAX_BOOKMARK_NOTE_LENGTH, MAX_BOOKMARK_TEXT_LENGTH } from '@liteuni/litekeep-shared/schemas/bookmarks'
import {
  DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE,
  MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE,
  zCreateImportSessionRequestSchema,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import { and, count, eq, exists, gt, lte } from 'drizzle-orm'
import { z } from 'zod'
import { actorFromContext, actorUserId, assertOwnership, authorize } from '../auth/actor'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, notFound } from '../errors/app-error'
import { List } from './lists'
import { parseInput } from './validation'

export type ImportSessionRow = typeof importSessions.$inferSelect
export type StagingBookmarkRow = typeof importStagingBookmarks.$inferSelect

class ImportSessionsRepository {
  private readonly db: DB

  constructor(db: DB) {
    this.db = db
  }

  async get(id: string): Promise<ImportSessionRow | null> {
    const result = await this.db.query.importSessions.findFirst({
      where: eq(importSessions.id, id),
    })
    return result ?? null
  }

  async create(userId: string, input: ZCreateImportSessionRequest): Promise<ImportSessionRow> {
    const [result] = await this.db
      .insert(importSessions)
      .values({
        name: input.name,
        userId,
        rootListId: input.rootListId ?? null,
        status: 'staging',
      })
      .returning()

    return result
  }

  async getAll(userId: string): Promise<ImportSessionRow[]> {
    return this.db.query.importSessions.findMany({
      where: eq(importSessions.userId, userId),
      orderBy: (sessions, { desc }) => [desc(sessions.createdAt)],
    })
  }

  async getStatusCounts(sessionId: string) {
    return this.db
      .select({
        status: importStagingBookmarks.status,
        count: count(),
      })
      .from(importStagingBookmarks)
      .where(eq(importStagingBookmarks.importSessionId, sessionId))
      .groupBy(importStagingBookmarks.status)
  }

  async delete(id: string): Promise<boolean> {
    const res = await this.db
      .delete(importSessions)
      .where(eq(importSessions.id, id))
      .returning({ id: importSessions.id })
    return res.length > 0
  }

  async insertStagingBookmarks(
    rows: {
      importSessionId: string
      type: 'link' | 'text' | 'asset'
      url?: string
      title?: string
      content?: string
      note?: string
      tags: string[]
      listIds: string[]
      sourceAddedAt?: Date
      archived?: boolean
      status: ZImportSessionBookmarkStatus
    }[],
  ): Promise<void> {
    await this.db.insert(importStagingBookmarks).values(rows)
  }

  async updateStatus(
    id: string,
    status: 'staging' | 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'archived',
  ): Promise<void> {
    await this.db.update(importSessions).set({ status }).where(eq(importSessions.id, id))
  }

  async archiveCompleted(cutoff: Date): Promise<number> {
    const sessions = await this.db
      .select({ id: importSessions.id })
      .from(importSessions)
      .where(and(eq(importSessions.status, 'completed'), lte(importSessions.completedAt, cutoff)))

    let archivedCount = 0
    for (const session of sessions) {
      const statusCounts = await this.db
        .select({
          status: importStagingBookmarks.status,
          count: count(),
        })
        .from(importStagingBookmarks)
        .where(eq(importStagingBookmarks.importSessionId, session.id))
        .groupBy(importStagingBookmarks.status)

      const stats = {
        totalBookmarks: 0,
        completedBookmarks: 0,
        failedBookmarks: 0,
        pendingBookmarks: 0,
        processingBookmarks: 0,
      }

      for (const { status, count: itemCount } of statusCounts) {
        stats.totalBookmarks += itemCount
        switch (status) {
          case 'pending':
            stats.pendingBookmarks += itemCount
            break
          case 'processing':
            stats.processingBookmarks += itemCount
            break
          case 'completed':
            stats.completedBookmarks += itemCount
            break
          case 'failed':
            stats.failedBookmarks += itemCount
            break
        }
      }

      const archivedSession = exists(
        this.db
          .select({ id: importSessions.id })
          .from(importSessions)
          .where(and(eq(importSessions.id, session.id), eq(importSessions.status, 'archived'))),
      )

      const [updated] = await this.db.batch([
        this.db
          .update(importSessions)
          .set({ status: 'archived', ...stats })
          .where(and(eq(importSessions.id, session.id), eq(importSessions.status, 'completed')))
          .returning({ id: importSessions.id }),
        this.db
          .delete(importStagingBookmarks)
          .where(and(eq(importStagingBookmarks.importSessionId, session.id), archivedSession)),
        this.db
          .delete(importSessionBookmarks)
          .where(and(eq(importSessionBookmarks.importSessionId, session.id), archivedSession)),
      ])

      if (updated.length > 0) {
        archivedCount++
      }
    }

    return archivedCount
  }

  async getStagingBookmarks(
    sessionId: string,
    filter?: 'all' | 'accepted' | 'rejected' | 'skipped_duplicate' | 'pending',
    cursor?: string,
    limit = 50,
  ): Promise<{ items: StagingBookmarkRow[]; nextCursor: string | null }> {
    const results = await this.db
      .select()
      .from(importStagingBookmarks)
      .where(
        and(
          eq(importStagingBookmarks.importSessionId, sessionId),
          filter && filter !== 'all'
            ? filter === 'pending'
              ? eq(importStagingBookmarks.status, 'pending')
              : eq(importStagingBookmarks.result, filter)
            : undefined,
          cursor !== undefined && cursor.length > 0 ? gt(importStagingBookmarks.id, cursor) : undefined,
        ),
      )
      .orderBy(importStagingBookmarks.id)
      .limit(limit + 1)

    const hasMore = results.length > limit
    return {
      items: results.slice(0, limit),
      nextCursor: hasMore ? results[limit - 1].id : null,
    }
  }
}

export class ImportSessionsService {
  private readonly repo: ImportSessionsRepository

  constructor(db: DB) {
    this.repo = new ImportSessionsRepository(db)
  }

  async create(actor: Actor, input: ZCreateImportSessionRequest): Promise<ImportSessionRow> {
    return this.repo.create(actorUserId(actor), input)
  }

  async get(actor: Actor, sessionId: string): Promise<Authorized<ImportSessionRow>> {
    const session = await this.repo.get(sessionId)
    return authorize(session!, () => {
      if (!session) {
        throw notFound('Import session not found')
      }
      assertOwnership(actor, session.userId)
    })
  }

  async getWithStats(session: Authorized<ImportSessionRow>): Promise<ZImportSessionWithStats> {
    return this.buildStats(session)
  }

  async listWithStats(actor: Actor): Promise<ZImportSessionWithStats[]> {
    const sessions = await this.repo.getAll(actorUserId(actor))
    return Promise.all(sessions.map(async s => this.buildStats(s)))
  }

  async delete(session: Authorized<ImportSessionRow>): Promise<void> {
    const deleted = await this.repo.delete(session.id)
    if (!deleted) {
      throw notFound('Import session not found')
    }
  }

  async stageBookmarks(
    session: Authorized<ImportSessionRow>,
    bookmarksInput: {
      type: 'link' | 'text' | 'asset'
      url?: string
      title?: string
      content?: string
      note?: string
      tags: string[]
      listIds: string[]
      sourceAddedAt?: Date
      archived?: boolean
    }[],
  ): Promise<void> {
    if (session.status !== 'staging') {
      throw badRequest('Session not in staging status')
    }

    const validBookmarks = bookmarksInput.filter(bookmark => {
      if (bookmark.type === 'link' && (bookmark.url === undefined || bookmark.url.length === 0)) {
        return false
      }
      if (bookmark.type === 'text' && (bookmark.content === undefined || bookmark.content.length === 0)) {
        return false
      }
      return true
    })

    if (validBookmarks.length === 0) {
      return
    }

    await this.repo.insertStagingBookmarks(
      validBookmarks.map(bookmark => ({
        importSessionId: session.id,
        type: bookmark.type,
        url: bookmark.url,
        title: bookmark.title,
        content: bookmark.content,
        note: bookmark.note,
        tags: bookmark.tags,
        listIds: bookmark.listIds,
        sourceAddedAt: bookmark.sourceAddedAt,
        archived: bookmark.archived,
        status: 'pending' as const,
      })),
    )
  }

  async finalize(session: Authorized<ImportSessionRow>): Promise<void> {
    if (session.status !== 'staging') {
      throw badRequest('Session not in staging status')
    }

    await this.repo.updateStatus(session.id, 'pending')
  }

  async pause(session: Authorized<ImportSessionRow>): Promise<void> {
    if (!['pending', 'running'].includes(session.status)) {
      throw badRequest('Session cannot be paused in current status')
    }

    await this.repo.updateStatus(session.id, 'paused')
  }

  async resume(session: Authorized<ImportSessionRow>): Promise<void> {
    if (session.status !== 'paused') {
      throw badRequest('Session not paused')
    }

    await this.repo.updateStatus(session.id, 'pending')
  }

  /** Worker-only sweep archiving completed sessions across all users */
  async archiveCompletedSystem(cutoff: Date): Promise<number> {
    return this.repo.archiveCompleted(cutoff)
  }

  async getStagingBookmarks(
    session: Authorized<ImportSessionRow>,
    filter?: 'all' | 'accepted' | 'rejected' | 'skipped_duplicate' | 'pending',
    cursor?: string,
    limit = 50,
  ) {
    return this.repo.getStagingBookmarks(session.id, filter, cursor, limit)
  }

  private async buildStats(session: ImportSessionRow): Promise<ZImportSessionWithStats> {
    if (session.status === 'archived') {
      return {
        ...session,
        totalBookmarks: session.totalBookmarks,
        completedBookmarks: session.completedBookmarks,
        failedBookmarks: session.failedBookmarks,
        pendingBookmarks: session.pendingBookmarks,
        processingBookmarks: session.processingBookmarks,
      }
    }

    const statusCounts = await this.repo.getStatusCounts(session.id)

    const stats = {
      totalBookmarks: 0,
      completedBookmarks: 0,
      failedBookmarks: 0,
      pendingBookmarks: 0,
      processingBookmarks: 0,
    }

    for (const { status, count: itemCount } of statusCounts) {
      stats.totalBookmarks += itemCount
      switch (status) {
        case 'pending':
          stats.pendingBookmarks += itemCount
          break
        case 'processing':
          stats.processingBookmarks += itemCount
          break
        case 'completed':
          stats.completedBookmarks += itemCount
          break
        case 'failed':
          stats.failedBookmarks += itemCount
          break
      }
    }

    return {
      ...session,
      ...stats,
    }
  }
}

export const zStageImportedBookmarksSchema = z.object({
  importSessionId: z.string(),
  bookmarks: z
    .array(
      z.object({
        type: z.enum(['link', 'text', 'asset']),
        url: z.string().optional(),
        title: z.string().optional(),
        content: z.string().max(MAX_BOOKMARK_TEXT_LENGTH).optional(),
        note: z.string().max(MAX_BOOKMARK_NOTE_LENGTH).optional(),
        tags: z.array(z.string()).default([]),
        listIds: z.array(z.string()).default([]),
        sourceAddedAt: z.date().optional(),
        archived: z.boolean().optional(),
      }),
    )
    .max(50),
})

export const zGetImportSessionResultsSchema = z.object({
  importSessionId: z.string(),
  filter: z.enum(['all', 'accepted', 'rejected', 'skipped_duplicate', 'pending']).optional(),
  cursor: z.string().optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE)
    .default(DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE),
})

async function getAuthorizedSession(
  ctx: AuthedContext,
  importSessionId: string,
): Promise<{
  svc: ImportSessionsService
  session: Authorized<ImportSessionRow>
}> {
  const svc = new ImportSessionsService(ctx.db)
  const session = await svc.get(actorFromContext(ctx), importSessionId)
  return { svc, session }
}

export const importSessionsService = {
  async createImportSession(
    ctx: AuthedContext,
    rawInput: z.input<typeof zCreateImportSessionRequestSchema>,
  ): Promise<{ id: string }> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const input = parseInput(zCreateImportSessionRequestSchema, rawInput)
    if (input.rootListId !== undefined) {
      const list = await List.fromId(ctx, input.rootListId)
      if (list.type === 'smart') {
        throw badRequest('Smart lists cannot be used as an import root list')
      }
      list.ensureCanEdit()
    }
    const svc = new ImportSessionsService(ctx.db)
    const session = await svc.create(actorFromContext(ctx), input)
    return { id: session.id }
  },

  async getImportSessionStats(
    ctx: AuthedContext,
    rawInput: { importSessionId: string },
  ): Promise<ZImportSessionWithStats> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'read'))
    const { svc, session } = await getAuthorizedSession(ctx, rawInput.importSessionId)
    return svc.getWithStats(session)
  },

  async listImportSessions(ctx: AuthedContext): Promise<{ sessions: ZImportSessionWithStats[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'read'))
    const svc = new ImportSessionsService(ctx.db)
    const sessions = await svc.listWithStats(actorFromContext(ctx))
    return { sessions }
  },

  async deleteImportSession(ctx: AuthedContext, rawInput: { importSessionId: string }): Promise<{ success: boolean }> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const { svc, session } = await getAuthorizedSession(ctx, rawInput.importSessionId)
    await svc.delete(session)
    return { success: true }
  },

  async stageImportedBookmarks(
    ctx: AuthedContext,
    rawInput: z.input<typeof zStageImportedBookmarksSchema>,
  ): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const input = parseInput(zStageImportedBookmarksSchema, rawInput)
    const { svc, session } = await getAuthorizedSession(ctx, input.importSessionId)
    await svc.stageBookmarks(session, input.bookmarks)
  },

  async finalizeImportStaging(ctx: AuthedContext, rawInput: { importSessionId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const { svc, session } = await getAuthorizedSession(ctx, rawInput.importSessionId)
    await svc.finalize(session)
  },

  async pauseImportSession(ctx: AuthedContext, rawInput: { importSessionId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const { svc, session } = await getAuthorizedSession(ctx, rawInput.importSessionId)
    await svc.pause(session)
  },

  async resumeImportSession(ctx: AuthedContext, rawInput: { importSessionId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'readwrite'))
    const { svc, session } = await getAuthorizedSession(ctx, rawInput.importSessionId)
    await svc.resume(session)
  },

  async getImportSessionResults(ctx: AuthedContext, rawInput: z.input<typeof zGetImportSessionResultsSchema>) {
    assertApiKeyScope(ctx, getApiKeyScope('importSessions', 'read'))
    const input = parseInput(zGetImportSessionResultsSchema, rawInput)
    const { svc, session } = await getAuthorizedSession(ctx, input.importSessionId)
    return svc.getStagingBookmarks(session, input.filter, input.cursor, input.limit)
  },
}
