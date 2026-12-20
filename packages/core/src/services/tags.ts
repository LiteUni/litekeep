import type { AuthedContext } from '../context/context'
import type {
  ZAttachedByEnum,
  ZGetTagResponse,
  ZTagBasic,
  ZTagListResponse,
} from '@liteuni/litekeep-shared/schemas/tags'
import { ciLike, isUniqueConstraintError } from '@liteuni/litekeep-db'
import { bookmarkTags, tagsOnBookmarks } from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import {
  zCreateTagRequestSchema,
  zTagListValidatedRequestSchema,
  zUpdateTagRequestSchema,
} from '@liteuni/litekeep-shared/schemas/tags'
import { switchCase } from '@liteuni/litekeep-shared/utils/switch'
import { and, asc, count, desc, eq, gt, inArray, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, forbidden, notFound } from '../errors/app-error'
import { addLogFields, runWithRequestEventLog } from '../events/index'
import { triggerSearchReindex } from '../queues/queues'
import { parseInput } from './validation'

export const zMergeTagsSchema = z.object({
  intoTagId: z.string(),
  fromTagIds: z.array(z.string()),
})

export class Tag {
  readonly ctx: AuthedContext
  tag: typeof bookmarkTags.$inferSelect

  private constructor(ctx: AuthedContext, tag: typeof bookmarkTags.$inferSelect) {
    this.ctx = ctx
    this.tag = tag
  }

  static async fromId(ctx: AuthedContext, id: string): Promise<Tag> {
    const tag = await ctx.db.query.bookmarkTags.findFirst({
      where: eq(bookmarkTags.id, id),
    })

    if (!tag) {
      throw notFound('Tag not found')
    }

    if (tag.userId !== ctx.user.id) {
      throw forbidden('User is not allowed to access resource')
    }

    return new Tag(ctx, tag)
  }

  static async create(ctx: AuthedContext, input: z.infer<typeof zCreateTagRequestSchema>): Promise<Tag> {
    try {
      const [result] = await ctx.db
        .insert(bookmarkTags)
        .values({
          name: input.name,
          userId: ctx.user.id,
        })
        .returning()

      return new Tag(ctx, result)
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        throw badRequest('Tag name already exists for this user.')
      }
      throw e
    }
  }

  static async getAll(
    ctx: AuthedContext,
    opts: {
      nameContains?: string
      ids?: string[]
      attachedBy?: 'ai' | 'human' | 'none'
      sortBy?: 'name' | 'usage' | 'relevance'
      pagination?: {
        page: number
        limit: number
      }
    } = {},
  ): Promise<ZTagListResponse> {
    const sortBy = opts.sortBy ?? 'usage'

    const countAi = sql<number>`
      SUM(CASE WHEN ${tagsOnBookmarks.attachedBy} = 'ai' THEN 1 ELSE 0 END)
    `.mapWith(Number)
    const countHuman = sql<number>`
      SUM(CASE WHEN ${tagsOnBookmarks.attachedBy} = 'human' THEN 1 ELSE 0 END)
    `.mapWith(Number)
    const countAny = sql<number>`COUNT(${tagsOnBookmarks.tagId})`.mapWith(Number)

    const qSql = ctx.db
      .select({
        id: bookmarkTags.id,
        name: bookmarkTags.name,
        countAttachedByAi: countAi.as('countAttachedByAi'),
        countAttachedByHuman: countHuman.as('countAttachedByHuman'),
        count: countAny.as('count'),
      })
      .from(bookmarkTags)
      .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
      .where(
        and(
          eq(bookmarkTags.userId, ctx.user.id),
          opts.nameContains !== undefined && opts.nameContains.length > 0
            ? ciLike(bookmarkTags.name, `%${opts.nameContains}%`)
            : undefined,
          opts.ids && opts.ids.length > 0 ? inArray(bookmarkTags.id, opts.ids) : undefined,
        ),
      )
      .groupBy(bookmarkTags.id, bookmarkTags.name)
      .orderBy(
        ...switchCase(sortBy, {
          name: [asc(sql`lower(${bookmarkTags.name})`)],
          usage: [desc(sql`count`)],
          relevance: [
            desc(sql<number>`
            CASE
              WHEN lower(${opts.nameContains ?? ''}) = lower(${bookmarkTags.name}) THEN 2
              WHEN ${ciLike(bookmarkTags.name, opts.nameContains !== undefined && opts.nameContains.length > 0 ? `${opts.nameContains}%` : '')} THEN 1
              ELSE 0
            END`),
            asc(sql<number>`length(${bookmarkTags.name})`),
          ],
        }),
      )
      .having(
        opts.attachedBy
          ? switchCase(opts.attachedBy, {
              ai: and(eq(countHuman, 0), gt(countAi, 0)),
              human: gt(countHuman, 0),
              none: eq(countAny, 0),
            })
          : undefined,
      )

    if (opts.pagination) {
      qSql.offset(opts.pagination.page * opts.pagination.limit)
      qSql.limit(opts.pagination.limit + 1)
    }
    const tags = await qSql

    let nextCursor = null
    if (opts.pagination && tags.length > opts.pagination.limit) {
      tags.pop()
      nextCursor = {
        page: opts.pagination.page + 1,
      }
    }

    return {
      tags: tags.map(t => ({
        id: t.id,
        name: t.name,
        numBookmarks: t.count,
        numBookmarksByAttachedType: {
          ai: t.countAttachedByAi,
          human: t.countAttachedByHuman,
        },
      })),
      nextCursor,
    }
  }

  static async deleteUnused(ctx: AuthedContext): Promise<number> {
    const res = await ctx.db
      .delete(bookmarkTags)
      .where(
        and(
          eq(bookmarkTags.userId, ctx.user.id),
          notExists(
            ctx.db
              .select({ id: tagsOnBookmarks.tagId })
              .from(tagsOnBookmarks)
              .where(eq(tagsOnBookmarks.tagId, bookmarkTags.id)),
          ),
        ),
      )
      .returning({ id: bookmarkTags.id })
    return res.length
  }

  static async merge(
    ctx: AuthedContext,
    input: {
      intoTagId: string
      fromTagIds: string[]
    },
  ): Promise<{
    mergedIntoTagId: string
    deletedTags: string[]
  }> {
    const requestedTags = new Set([input.intoTagId, ...input.fromTagIds])
    if (input.fromTagIds.includes(input.intoTagId)) {
      throw badRequest('Cannot merge tag into itself')
    }

    const affectedTags = await ctx.db.query.bookmarkTags.findMany({
      where: and(eq(bookmarkTags.userId, ctx.user.id), inArray(bookmarkTags.id, [...requestedTags])),
      columns: {
        id: true,
        userId: true,
      },
    })

    if (affectedTags.some(t => t.userId !== ctx.user.id)) {
      throw forbidden('User is not allowed to access resource')
    }
    if (affectedTags.length !== requestedTags.size) {
      throw notFound('One or more tags not found')
    }

    const unlinked = await ctx.db.select().from(tagsOnBookmarks).where(inArray(tagsOnBookmarks.tagId, input.fromTagIds))

    const deleteOldLinksStmt = ctx.db.delete(tagsOnBookmarks).where(inArray(tagsOnBookmarks.tagId, input.fromTagIds))
    const deleteTagsStmt = ctx.db
      .delete(bookmarkTags)
      .where(and(inArray(bookmarkTags.id, input.fromTagIds), eq(bookmarkTags.userId, ctx.user.id)))
      .returning({ id: bookmarkTags.id })

    let deletedTags: { id: string }[]
    if (unlinked.length > 0) {
      const insertNewLinksStmt = ctx.db
        .insert(tagsOnBookmarks)
        .values(
          unlinked.map(u => ({
            ...u,
            tagId: input.intoTagId,
          })),
        )
        .onConflictDoNothing()
      const [, , deleted] = await ctx.db.batch([deleteOldLinksStmt, insertNewLinksStmt, deleteTagsStmt])
      deletedTags = deleted
    } else {
      const [, deleted] = await ctx.db.batch([deleteOldLinksStmt, deleteTagsStmt])
      deletedTags = deleted
    }

    const affectedBookmarks = unlinked.map(u => u.bookmarkId)

    try {
      await Promise.all(affectedBookmarks.map(async id => triggerSearchReindex(ctx.env, id, { groupId: ctx.user.id })))
    } catch (e) {
      console.error('Failed to reindex affected bookmarks', e)
    }

    return {
      deletedTags: deletedTags.map(t => t.id),
      mergedIntoTagId: input.intoTagId,
    }
  }

  async delete(): Promise<void> {
    const affectedBookmarks = await this.ctx.db
      .select({ bookmarkId: tagsOnBookmarks.bookmarkId })
      .from(tagsOnBookmarks)
      .where(eq(tagsOnBookmarks.tagId, this.tag.id))

    const res = await this.ctx.db
      .delete(bookmarkTags)
      .where(and(eq(bookmarkTags.id, this.tag.id), eq(bookmarkTags.userId, this.ctx.user.id)))
      .returning({ id: bookmarkTags.id })

    if (res.length === 0) {
      throw notFound('Tag not found')
    }

    await Promise.all(
      affectedBookmarks.map(async ({ bookmarkId }) =>
        triggerSearchReindex(this.ctx.env, bookmarkId, { groupId: this.ctx.user.id }),
      ),
    )
  }

  async update(input: z.infer<typeof zUpdateTagRequestSchema>): Promise<void> {
    try {
      const result = await this.ctx.db
        .update(bookmarkTags)
        .set({ name: input.name })
        .where(and(eq(bookmarkTags.id, this.tag.id), eq(bookmarkTags.userId, this.ctx.user.id)))
        .returning()

      if (result.length === 0) {
        throw notFound('Tag not found')
      }

      this.tag = result[0]

      try {
        const affectedBookmarks = await this.ctx.db.query.tagsOnBookmarks.findMany({
          where: eq(tagsOnBookmarks.tagId, this.tag.id),
          columns: { bookmarkId: true },
        })
        await Promise.all(
          affectedBookmarks
            .map(b => b.bookmarkId)
            .map(async id => triggerSearchReindex(this.ctx.env, id, { groupId: this.ctx.user.id })),
        )
      } catch (e) {
        console.error('Failed to reindex affected bookmarks', e)
      }
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        throw badRequest('Tag name already exists. You might want to consider a merge instead.')
      }
      throw e
    }
  }

  static _aggregateStats(res: { attachedBy: 'ai' | 'human' | null; count: number }[]) {
    const numBookmarksByAttachedType = res.reduce<Record<ZAttachedByEnum, number>>(
      (acc, curr) => {
        if (curr.attachedBy) {
          acc[curr.attachedBy] += curr.count
        }
        return acc
      },
      { ai: 0, human: 0 },
    )
    return {
      numBookmarks: numBookmarksByAttachedType.ai + numBookmarksByAttachedType.human,
      numBookmarksByAttachedType,
    }
  }

  async getStats(): Promise<ZGetTagResponse> {
    const res = await this.ctx.db
      .select({
        id: bookmarkTags.id,
        name: bookmarkTags.name,
        attachedBy: tagsOnBookmarks.attachedBy,
        count: count(),
      })
      .from(bookmarkTags)
      .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
      .where(and(eq(bookmarkTags.id, this.tag.id), eq(bookmarkTags.userId, this.ctx.user.id)))
      .groupBy(tagsOnBookmarks.attachedBy)

    if (res.length === 0) {
      throw notFound('Tag not found')
    }

    return {
      id: res[0].id,
      name: res[0].name,
      ...Tag._aggregateStats(res),
    }
  }

  asBasicTag(): ZTagBasic {
    return {
      id: this.tag.id,
      name: this.tag.name,
    }
  }
}

export const tagsService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zCreateTagRequestSchema>): Promise<ZTagBasic> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'readwrite'))
    const input = parseInput(zCreateTagRequestSchema, rawInput)
    return runWithRequestEventLog('tag.create', ctx, async () => {
      const tag = await Tag.create(ctx, input)
      addLogFields({ 'tag.id': tag.tag.id })
      return tag.asBasicTag()
    })
  },

  async get(ctx: AuthedContext, rawInput: { tagId: string }): Promise<ZGetTagResponse> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'read'))
    const tag = await Tag.fromId(ctx, rawInput.tagId)
    return tag.getStats()
  },

  async delete(ctx: AuthedContext, rawInput: { tagId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'readwrite'))
    const tag = await Tag.fromId(ctx, rawInput.tagId)
    await tag.delete()
  },

  async deleteUnused(ctx: AuthedContext): Promise<{ deletedTags: number }> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'readwrite'))
    const deletedCount = await Tag.deleteUnused(ctx)
    return { deletedTags: deletedCount }
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdateTagRequestSchema>): Promise<ZTagBasic> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'readwrite'))
    const input = parseInput(zUpdateTagRequestSchema, rawInput)
    const tag = await Tag.fromId(ctx, input.tagId)
    await tag.update(input)
    return tag.asBasicTag()
  },

  async merge(
    ctx: AuthedContext,
    rawInput: z.input<typeof zMergeTagsSchema>,
  ): Promise<{ mergedIntoTagId: string; deletedTags: string[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'readwrite'))
    const input = parseInput(zMergeTagsSchema, rawInput)
    return Tag.merge(ctx, input)
  },

  async list(
    ctx: AuthedContext,
    rawInput: z.input<typeof zTagListValidatedRequestSchema> = {},
  ): Promise<ZTagListResponse> {
    assertApiKeyScope(ctx, getApiKeyScope('tags', 'read'))
    const input = parseInput(zTagListValidatedRequestSchema, rawInput)
    return Tag.getAll(ctx, {
      nameContains: input.nameContains,
      ids: input.ids,
      attachedBy: input.attachedBy,
      sortBy: input.sortBy,
      pagination:
        input.limit !== undefined && input.limit > 0
          ? {
              page: input.cursor?.page ?? 0,
              limit: input.limit,
            }
          : undefined,
    })
  },
}
