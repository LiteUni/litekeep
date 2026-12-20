import type { Actor, Authorized } from '../auth/actor'
import type { AuthedContext } from '../context/context'
import type { ZWebhookRequest } from '../queues/queues'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { EnqueueOptions } from '@liteuni/litekeep-shared/queueing'
import type { ZWebhook } from '@liteuni/litekeep-shared/schemas/webhooks'
import type { z } from 'zod'
import { webhooksTable } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zNewWebhookSchema, zUpdateWebhookSchema } from '@liteuni/litekeep-shared/schemas/webhooks'
import { and, count, eq } from 'drizzle-orm'
import { actorFromContext, actorUserId, assertOwnership, authorize } from '../auth/actor'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, notFound } from '../errors/app-error'
import { WebhookQueue } from '../queues/queues'
import { parseInput } from './validation'

export type Webhook = typeof webhooksTable.$inferSelect

function toPublicWebhook(webhook: Webhook): ZWebhook {
  const { token, ...rest } = webhook
  return {
    ...rest,
    hasToken: token !== null,
  }
}

export class WebhooksService {
  private readonly db: DB
  private readonly env?: LitekeepEnv

  constructor(db: DB, env?: LitekeepEnv) {
    this.db = db
    this.env = env
  }

  async get(actor: Actor, id: string): Promise<Authorized<Webhook>> {
    const webhook = await this.db.query.webhooksTable.findFirst({
      where: eq(webhooksTable.id, id),
    })

    return authorize(webhook!, () => {
      if (!webhook) {
        throw notFound('Webhook not found')
      }
      assertOwnership(actor, webhook.userId)
    })
  }

  async create(actor: Actor, input: z.infer<typeof zNewWebhookSchema>): Promise<Webhook> {
    const userId = actorUserId(actor)
    const maxWebhooks = getServerConfig(this.env).webhook.maxWebhooksPerUser
    const [{ webhookCount }] = await this.db
      .select({ webhookCount: count() })
      .from(webhooksTable)
      .where(eq(webhooksTable.userId, userId))

    if (webhookCount >= maxWebhooks) {
      throw badRequest(`You have reached the maximum number of webhooks (${maxWebhooks})`)
    }

    const [result] = await this.db
      .insert(webhooksTable)
      .values({
        url: input.url,
        events: input.events,
        token: input.token,
        userId,
      })
      .returning()

    return result
  }

  async update(webhook: Authorized<Webhook>, input: z.infer<typeof zUpdateWebhookSchema>): Promise<Webhook> {
    const result = (
      await this.db
        .update(webhooksTable)
        .set({
          url: input.url,
          events: input.events,
          token: input.token,
        })
        .where(and(eq(webhooksTable.id, webhook.id), eq(webhooksTable.userId, webhook.userId)))
        .returning()
    ).at(0)

    if (result === undefined) {
      throw notFound('Webhook not found')
    }

    return result
  }

  async getAll(actor: Actor): Promise<Webhook[]> {
    return this.db.query.webhooksTable.findMany({
      where: eq(webhooksTable.userId, actorUserId(actor)),
    })
  }

  async delete(webhook: Authorized<Webhook>): Promise<void> {
    const result = await this.db
      .delete(webhooksTable)
      .where(and(eq(webhooksTable.id, webhook.id), eq(webhooksTable.userId, webhook.userId)))
      .returning({ id: webhooksTable.id })

    if (result.length === 0) {
      throw notFound('Webhook not found')
    }
  }

  async triggerWebhook(
    bookmarkId: string,
    operation: ZWebhookRequest['operation'],
    userId: string,
    env: LitekeepEnv,
    opts?: EnqueueOptions,
  ): Promise<void> {
    const webhooks = await this.db.query.webhooksTable.findMany({
      where: eq(webhooksTable.userId, userId),
      columns: { events: true },
    })

    if (webhooks.some(w => w.events.includes(operation))) {
      await WebhookQueue.enqueue(env, { bookmarkId, userId, operation }, opts)
    }
  }
}

export const webhooksService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewWebhookSchema>): Promise<ZWebhook> {
    assertApiKeyScope(ctx, getApiKeyScope('webhooks', 'readwrite'))
    const input = parseInput(zNewWebhookSchema, rawInput)
    const webhook = await new WebhooksService(ctx.db, ctx.env).create(actorFromContext(ctx), input)
    return toPublicWebhook(webhook)
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdateWebhookSchema>): Promise<ZWebhook> {
    assertApiKeyScope(ctx, getApiKeyScope('webhooks', 'readwrite'))
    const input = parseInput(zUpdateWebhookSchema, rawInput)
    const svc = new WebhooksService(ctx.db, ctx.env)
    const existing = await svc.get(actorFromContext(ctx), input.webhookId)
    const updated = await svc.update(existing, input)
    return toPublicWebhook(updated)
  },

  async list(ctx: AuthedContext): Promise<{ webhooks: ZWebhook[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('webhooks', 'read'))
    const webhooks = await new WebhooksService(ctx.db, ctx.env).getAll(actorFromContext(ctx))
    return { webhooks: webhooks.map(toPublicWebhook) }
  },

  async delete(ctx: AuthedContext, rawInput: { webhookId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('webhooks', 'readwrite'))
    const svc = new WebhooksService(ctx.db, ctx.env)
    const existing = await svc.get(actorFromContext(ctx), rawInput.webhookId)
    await svc.delete(existing)
  },
}
