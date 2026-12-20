import type { Actor, Authorized } from '../auth/actor'
import type { AuthedContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type {
  ZGetAllHighlightsResponse,
  ZHighlight,
  ZHighlightColor,
  ZHighlightWithBookmark,
} from '@liteuni/litekeep-shared/schemas/highlights'
import type { ZCursor } from '@liteuni/litekeep-shared/schemas/pagination'
import type { SQL } from 'drizzle-orm'
import { ciLike } from '@liteuni/litekeep-db'
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarksInLists,
  bookmarkTexts,
  highlights,
  listCollaborators,
} from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import {
  DEFAULT_NUM_HIGHLIGHTS_PER_PAGE,
  zHighlightColorSchema,
  zNewHighlightSchema,
  zUpdateHighlightSchema,
} from '@liteuni/litekeep-shared/schemas/highlights'
import { zCursorV2 } from '@liteuni/litekeep-shared/schemas/pagination'
import { and, desc, eq, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorFromContext, actorUserId, assertOwnership, authorize } from '../auth/actor'
import { assertApiKeyScope } from '../auth/scopes'
import { notFound } from '../errors/app-error'
import { parseInput } from './validation'

export type Highlight = typeof highlights.$inferSelect

export interface HighlightsPage {
  highlights: ZHighlightWithBookmark[]
  nextCursor: ZCursor | null
}

class HighlightsRepository {
  private readonly db: DB

  constructor(db: DB) {
    this.db = db
  }

  async findById(id: string): Promise<Highlight | undefined> {
    return this.db.query.highlights.findFirst({
      where: eq(highlights.id, id),
    })
  }

  async create(userId: string, input: z.infer<typeof zNewHighlightSchema>): Promise<Highlight> {
    const [result] = await this.db
      .insert(highlights)
      .values({
        bookmarkId: input.bookmarkId,
        startOffset: input.startOffset,
        endOffset: input.endOffset,
        color: input.color,
        text: input.text,
        note: input.note,
        userId,
      })
      .returning()

    return result
  }

  async getForBookmark(bookmarkId: string): Promise<Highlight[]> {
    return this.db.query.highlights.findMany({
      where: eq(highlights.bookmarkId, bookmarkId),
      orderBy: [desc(highlights.createdAt), desc(highlights.id)],
    })
  }

  async getAll(userId: string, cursor?: ZCursor | null, limit = 50, color?: ZHighlightColor): Promise<HighlightsPage> {
    return this.findPage(
      and(eq(highlights.userId, userId), color ? eq(highlights.color, color) : undefined),
      cursor,
      limit,
    )
  }

  async search(
    userId: string,
    searchText: string,
    cursor?: ZCursor | null,
    limit = 50,
    color?: ZHighlightColor,
  ): Promise<HighlightsPage> {
    const searchPattern = `%${searchText}%`
    return this.findPage(
      and(
        eq(highlights.userId, userId),
        color ? eq(highlights.color, color) : undefined,
        or(ciLike(highlights.text, searchPattern), ciLike(highlights.note, searchPattern)),
      ),
      cursor,
      limit,
    )
  }

  private async findPage(
    where: SQL | undefined,
    cursor: ZCursor | null | undefined,
    limit: number,
  ): Promise<HighlightsPage> {
    const results = await this.db
      .select({
        highlight: highlights,
        bookmarkTitle: bookmarks.title,
        linkTitle: bookmarkLinks.title,
        linkUrl: bookmarkLinks.url,
        textSourceUrl: bookmarkTexts.sourceUrl,
        assetFileName: bookmarkAssets.fileName,
        assetSourceUrl: bookmarkAssets.sourceUrl,
      })
      .from(highlights)
      .innerJoin(bookmarks, eq(highlights.bookmarkId, bookmarks.id))
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
      .where(
        and(
          where,
          cursor
            ? sql`(${highlights.createdAt}, ${highlights.id}) <= (${sql.param(cursor.createdAt, highlights.createdAt)}, ${cursor.id})`
            : undefined,
        ),
      )
      .orderBy(desc(highlights.createdAt), desc(highlights.id))
      .limit(limit + 1)

    let nextCursor: ZCursor | null = null
    if (results.length > limit) {
      const nextItem = results.pop()!
      nextCursor = {
        id: nextItem.highlight.id,
        createdAt: nextItem.highlight.createdAt,
      }
    }

    return {
      highlights: results.map(row => ({
        ...row.highlight,
        bookmark: {
          title:
            [row.bookmarkTitle?.trim(), row.linkTitle?.trim(), row.linkUrl, row.assetFileName].find(
              (v): v is string => v !== undefined && v !== null && v.length > 0,
            ) ?? null,
          url: row.linkUrl ?? row.textSourceUrl ?? row.assetSourceUrl ?? null,
        },
      })),
      nextCursor,
    }
  }

  async delete(id: string): Promise<Highlight | null> {
    const result = await this.db.delete(highlights).where(eq(highlights.id, id)).returning()

    return result[0] ?? null
  }

  async update(id: string, input: z.infer<typeof zUpdateHighlightSchema>): Promise<Highlight | null> {
    const result = await this.db
      .update(highlights)
      .set({
        color: input.color,
        note: input.note,
      })
      .where(eq(highlights.id, id))
      .returning()

    return result[0] ?? null
  }
}

export class HighlightsService {
  private readonly db: DB
  private readonly repo: HighlightsRepository

  constructor(db: DB) {
    this.db = db
    this.repo = new HighlightsRepository(db)
  }

  async get(actor: Actor, id: string): Promise<Authorized<Highlight>> {
    const highlight = await this.repo.findById(id)

    return authorize(highlight!, () => {
      if (!highlight) {
        throw notFound('Highlight not found')
      }
      assertOwnership(actor, highlight.userId)
    })
  }

  async create(actor: Actor, input: z.infer<typeof zNewHighlightSchema>): Promise<Highlight> {
    const bookmark = await this.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, input.bookmarkId),
      columns: { userId: true },
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    assertOwnership(actor, bookmark.userId, {
      notFoundOnDeny: true,
      notFoundMessage: 'Bookmark not found',
    })
    return this.repo.create(actorUserId(actor), input)
  }

  async getForBookmark(actor: Actor, bookmarkId: string): Promise<Highlight[]> {
    const userId = actorUserId(actor)
    const bookmark = await this.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      columns: { userId: true },
    })
    if (!bookmark) {
      throw notFound('Bookmark not found')
    }
    if (bookmark.userId !== userId) {
      const sharedAccess = await this.db
        .select({ listId: bookmarksInLists.listId })
        .from(bookmarksInLists)
        .innerJoin(bookmarkLists, eq(bookmarkLists.id, bookmarksInLists.listId))
        .leftJoin(
          listCollaborators,
          and(eq(listCollaborators.listId, bookmarkLists.id), eq(listCollaborators.userId, userId)),
        )
        .where(
          and(
            eq(bookmarksInLists.bookmarkId, bookmarkId),
            or(eq(bookmarkLists.userId, userId), eq(listCollaborators.userId, userId)),
          ),
        )
        .limit(1)
      if (sharedAccess.length === 0) {
        throw notFound('Bookmark not found')
      }
    }
    const rows = await this.repo.getForBookmark(bookmarkId)
    // Personal notes stay private to the highlight author on shared lists
    return rows.map(highlight => (highlight.userId === userId ? highlight : { ...highlight, note: null }))
  }

  async getAll(
    actor: Actor,
    cursor?: ZCursor | null,
    limit?: number,
    color?: ZHighlightColor,
  ): Promise<HighlightsPage> {
    return this.repo.getAll(actorUserId(actor), cursor, limit, color)
  }

  async search(
    actor: Actor,
    text: string,
    cursor?: ZCursor | null,
    limit?: number,
    color?: ZHighlightColor,
  ): Promise<HighlightsPage> {
    return this.repo.search(actorUserId(actor), text, cursor, limit, color)
  }

  async delete(highlight: Authorized<Highlight>): Promise<Highlight> {
    const result = await this.repo.delete(highlight.id)
    if (!result) {
      throw notFound('Highlight not found')
    }
    return result
  }

  async update(highlight: Authorized<Highlight>, input: z.infer<typeof zUpdateHighlightSchema>): Promise<Highlight> {
    const result = await this.repo.update(highlight.id, input)
    if (!result) {
      throw notFound('Highlight not found')
    }
    return result
  }
}

const zGetAllHighlightsSchema = z.object({
  cursor: zCursorV2.nullish(),
  limit: z.number().optional().default(DEFAULT_NUM_HIGHLIGHTS_PER_PAGE),
  color: zHighlightColorSchema.optional(),
})

const zSearchHighlightsSchema = z.object({
  text: z.string(),
  cursor: zCursorV2.nullish(),
  limit: z.number().optional().default(DEFAULT_NUM_HIGHLIGHTS_PER_PAGE),
  color: zHighlightColorSchema.optional(),
})

export const highlightsService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewHighlightSchema>): Promise<ZHighlight> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'readwrite'))
    const input = parseInput(zNewHighlightSchema, rawInput)
    return new HighlightsService(ctx.db).create(actorFromContext(ctx), input)
  },

  async getForBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<{ highlights: ZHighlight[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'read'))
    const res = await new HighlightsService(ctx.db).getForBookmark(actorFromContext(ctx), rawInput.bookmarkId)
    return { highlights: res }
  },

  async get(ctx: AuthedContext, rawInput: { highlightId: string }): Promise<ZHighlight> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'read'))
    return new HighlightsService(ctx.db).get(actorFromContext(ctx), rawInput.highlightId)
  },

  async getAll(
    ctx: AuthedContext,
    rawInput: z.input<typeof zGetAllHighlightsSchema> = {},
  ): Promise<ZGetAllHighlightsResponse> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'read'))
    const input = parseInput(zGetAllHighlightsSchema, rawInput)
    return new HighlightsService(ctx.db).getAll(actorFromContext(ctx), input.cursor, input.limit, input.color)
  },

  async search(
    ctx: AuthedContext,
    rawInput: z.input<typeof zSearchHighlightsSchema>,
  ): Promise<ZGetAllHighlightsResponse> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'read'))
    const input = parseInput(zSearchHighlightsSchema, rawInput)
    return new HighlightsService(ctx.db).search(
      actorFromContext(ctx),
      input.text,
      input.cursor,
      input.limit,
      input.color,
    )
  },

  async delete(ctx: AuthedContext, rawInput: { highlightId: string }): Promise<ZHighlight> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'readwrite'))
    const svc = new HighlightsService(ctx.db)
    const highlight = await svc.get(actorFromContext(ctx), rawInput.highlightId)
    return svc.delete(highlight)
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdateHighlightSchema>): Promise<ZHighlight> {
    assertApiKeyScope(ctx, getApiKeyScope('highlights', 'readwrite'))
    const input = parseInput(zUpdateHighlightSchema, rawInput)
    const svc = new HighlightsService(ctx.db)
    const highlight = await svc.get(actorFromContext(ctx), input.highlightId)
    return svc.update(highlight, input)
  },
}
