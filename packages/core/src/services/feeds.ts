import type { Actor, Authorized } from '../auth/actor'
import type { AuthedContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { ZFeed } from '@liteuni/litekeep-shared/schemas/feeds'
import type { z } from 'zod'
import { rssFeedsTable } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zNewFeedSchema, zUpdateFeedSchema } from '@liteuni/litekeep-shared/schemas/feeds'
import { and, count, eq } from 'drizzle-orm'
import { actorFromContext, actorUserId, assertOwnership, authorize } from '../auth/actor'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, notFound } from '../errors/app-error'
import { FeedQueue } from '../queues/queues'
import { parseInput } from './validation'

export type Feed = typeof rssFeedsTable.$inferSelect

export class FeedsService {
  private readonly db: DB
  private readonly env?: LitekeepEnv

  constructor(db: DB, env?: LitekeepEnv) {
    this.db = db
    this.env = env
  }

  async get(actor: Actor, id: string): Promise<Authorized<Feed>> {
    const feed = await this.db.query.rssFeedsTable.findFirst({
      where: eq(rssFeedsTable.id, id),
    })

    return authorize(feed!, () => {
      if (!feed) {
        throw notFound('Feed not found')
      }
      assertOwnership(actor, feed.userId)
    })
  }

  async create(actor: Actor, input: z.infer<typeof zNewFeedSchema>): Promise<Feed> {
    const userId = actorUserId(actor)
    const maxFeeds = getServerConfig(this.env).feeds.maxRssFeedsPerUser
    const [{ feedCount }] = await this.db
      .select({ feedCount: count() })
      .from(rssFeedsTable)
      .where(eq(rssFeedsTable.userId, userId))

    if (feedCount >= maxFeeds) {
      throw badRequest(`You have reached the maximum number of feeds (${maxFeeds})`)
    }

    const [result] = await this.db
      .insert(rssFeedsTable)
      .values({
        name: input.name,
        url: input.url,
        enabled: input.enabled,
        importTags: input.importTags,
        userId,
      })
      .returning()

    return result
  }

  async update(feed: Authorized<Feed>, input: z.infer<typeof zUpdateFeedSchema>): Promise<Feed> {
    const result = (
      await this.db
        .update(rssFeedsTable)
        .set({
          name: input.name,
          url: input.url,
          enabled: input.enabled,
          importTags: input.importTags,
        })
        .where(and(eq(rssFeedsTable.id, feed.id), eq(rssFeedsTable.userId, feed.userId)))
        .returning()
    ).at(0)

    if (result === undefined) {
      throw notFound('Feed not found')
    }

    return result
  }

  async getAll(actor: Actor): Promise<Feed[]> {
    return this.db.query.rssFeedsTable.findMany({
      where: eq(rssFeedsTable.userId, actorUserId(actor)),
    })
  }

  async delete(feed: Authorized<Feed>): Promise<void> {
    const result = await this.db
      .delete(rssFeedsTable)
      .where(and(eq(rssFeedsTable.id, feed.id), eq(rssFeedsTable.userId, feed.userId)))
      .returning({ id: rssFeedsTable.id })

    if (result.length === 0) {
      throw notFound('Feed not found')
    }
  }
}

export const feedsService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewFeedSchema>): Promise<ZFeed> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'readwrite'))
    const input = parseInput(zNewFeedSchema, rawInput)
    const svc = new FeedsService(ctx.db, ctx.env)
    return svc.create(actorFromContext(ctx), input)
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdateFeedSchema>): Promise<ZFeed> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'readwrite'))
    const input = parseInput(zUpdateFeedSchema, rawInput)
    const svc = new FeedsService(ctx.db, ctx.env)
    const feed = await svc.get(actorFromContext(ctx), input.feedId)
    return svc.update(feed, input)
  },

  async get(ctx: AuthedContext, rawInput: { feedId: string }): Promise<ZFeed> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'read'))
    const svc = new FeedsService(ctx.db, ctx.env)
    return svc.get(actorFromContext(ctx), rawInput.feedId)
  },

  async list(ctx: AuthedContext): Promise<{ feeds: ZFeed[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'read'))
    const svc = new FeedsService(ctx.db, ctx.env)
    const feeds = await svc.getAll(actorFromContext(ctx))
    return { feeds }
  },

  async delete(ctx: AuthedContext, rawInput: { feedId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'readwrite'))
    const svc = new FeedsService(ctx.db, ctx.env)
    const feed = await svc.get(actorFromContext(ctx), rawInput.feedId)
    await svc.delete(feed)
  },

  async fetchNow(ctx: AuthedContext, rawInput: { feedId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('feeds', 'readwrite'))
    const svc = new FeedsService(ctx.db, ctx.env)
    const feed = await svc.get(actorFromContext(ctx), rawInput.feedId)
    await FeedQueue.enqueue(ctx.env, { feedId: feed.id })
  },
}
