import type { CustomTestContext } from '../test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { WebhooksService, webhooksService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('webhooks Service', () => {
  it<CustomTestContext>('create webhook', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const newWebhook = await webhooksService.create(ctx, {
      url: 'https://example.com/webhook',
      events: ['created', 'edited'],
    })

    expect(newWebhook).toBeDefined()
    expect(newWebhook.url).toEqual('https://example.com/webhook')
    expect(newWebhook.events).toEqual(['created', 'edited'])
    expect(newWebhook.hasToken).toBe(false)
  })

  it<CustomTestContext>('update webhook', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdWebhook = await webhooksService.create(ctx, {
      url: 'https://example.com/webhook',
      events: ['created'],
    })

    const updatedWebhook = await webhooksService.update(ctx, {
      webhookId: createdWebhook.id,
      url: 'https://updated-example.com/webhook',
      events: ['created', 'edited'],
      token: 'test-token',
    })

    expect(updatedWebhook.url).toEqual('https://updated-example.com/webhook')
    expect(updatedWebhook.events).toEqual(['created', 'edited'])
    expect(updatedWebhook.hasToken).toBe(true)

    await expect(async () =>
      webhooksService.update(ctx, {
        webhookId: 'non-existent-id',
        url: 'https://fail.com',
        events: ['created'],
      }),
    ).rejects.toThrow(/Webhook not found/)
  })

  it<CustomTestContext>('list webhooks', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await webhooksService.create(ctx, {
      url: 'https://example1.com/webhook',
      events: ['created'],
    })
    await webhooksService.create(ctx, {
      url: 'https://example2.com/webhook',
      events: ['edited'],
    })

    const result = await webhooksService.list(ctx)
    expect(result.webhooks).toBeDefined()
    expect(result.webhooks.length).toBeGreaterThanOrEqual(2)
    expect(result.webhooks.some(w => w.url === 'https://example1.com/webhook')).toBe(true)
    expect(result.webhooks.some(w => w.url === 'https://example2.com/webhook')).toBe(true)
  })

  it<CustomTestContext>('delete webhook', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdWebhook = await webhooksService.create(ctx, {
      url: 'https://example.com/webhook',
      events: ['created'],
    })

    await webhooksService.delete(ctx, { webhookId: createdWebhook.id })

    await expect(async () =>
      webhooksService.update(ctx, {
        webhookId: createdWebhook.id,
        url: 'https://updated.com',
        events: ['created'],
      }),
    ).rejects.toThrow(/Webhook not found/)
  })

  it<CustomTestContext>('delete webhook returns not found when the row is gone', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const createdWebhook = await webhooksService.create(ctx, {
      url: 'https://example.com/webhook',
      events: ['created'],
    })

    await webhooksService.delete(ctx, { webhookId: createdWebhook.id })

    await expect(async () =>
      new WebhooksService(db).delete({
        id: createdWebhook.id,
        userId: ctx.user.id,
      } as never),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it<CustomTestContext>('privacy for webhooks', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const user1Webhook = await webhooksService.create(ctx0, {
      url: 'https://user1-webhook.com',
      events: ['created'],
    })
    const user2Webhook = await webhooksService.create(ctx1, {
      url: 'https://user2-webhook.com',
      events: ['created'],
    })

    await expect(async () => webhooksService.delete(ctx0, { webhookId: user2Webhook.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )
    await expect(async () =>
      webhooksService.update(ctx0, {
        webhookId: user2Webhook.id,
        url: 'https://fail.com',
        events: ['created'],
      }),
    ).rejects.toThrow(/User is not allowed to access resource/)

    const user1List = await webhooksService.list(ctx0)
    expect(user1List.webhooks.some(w => w.id === user1Webhook.id)).toBe(true)
    expect(user1List.webhooks.some(w => w.id === user2Webhook.id)).toBe(false)
  })

  it<CustomTestContext>('webhook limit enforcement', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    for (let i = 0; i < 100; i++) {
      await webhooksService.create(ctx, {
        url: `https://example${i}.com/webhook`,
        events: ['created'],
      })
    }

    await expect(async () =>
      webhooksService.create(ctx, {
        url: 'https://example101.com/webhook',
        events: ['created'],
      }),
    ).rejects.toThrow(/maximum number of webhooks \(100\)/)
  })
})
