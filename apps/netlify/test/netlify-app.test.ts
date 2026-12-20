import { resolveQueueConfig, resolveStorageConfig } from '@liteuni/litekeep-shared/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveNetlifyEnv } from '../src/env/resolve-env'
import { createNetlifyApiHandler } from '../src/functions/api'
import queueBackgroundHandler from '../src/functions/queue-background'
import { config as dailyConfig } from '../src/functions/scheduled-daily'
import { config as hourlyConfig } from '../src/functions/scheduled-hourly'
import { createNetlifyQueue } from '../src/queue/netlify-queue'

describe('netlify environment, queue, api handler, and scheduled functions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.QUEUE_WEBHOOK_SECRET
    delete process.env.BETTER_AUTH_SECRET
  })

  it('derives origin, binds Netlify Blobs when configured, and binds Netlify Background Functions', () => {
    const env = resolveNetlifyEnv({
      DEPLOY_PRIME_URL: 'https://deploy-preview.netlify.app',
      NETLIFY_BLOBS_TOKEN: 'nb-tok',
      NETLIFY_SITE_ID: 'site-123',
    })
    expect(env.PUBLIC_URL).toBe('https://deploy-preview.netlify.app')
    expect(env.API_URL).toBe('https://deploy-preview.netlify.app')
    expect(resolveStorageConfig(env)?.providerName).toBe('Netlify Blobs')
    expect(resolveQueueConfig(env)?.providerName).toBe('Netlify Background Functions')

    const s3Env = resolveNetlifyEnv({
      URL: 'https://litekeep.netlify.app',
      NETLIFY_BLOBS_TOKEN: 'nb-tok',
      NETLIFY_SITE_ID: 'site-123',
      S3_ENDPOINT: 'https://s3.example.com',
      S3_BUCKET: 'assets',
      S3_ACCESS_KEY_ID: 'ak',
      S3_SECRET_ACCESS_KEY: 'sk',
    })
    expect(resolveStorageConfig(s3Env)?.providerName).toBe('S3')
  })

  it('dispatches Netlify queue messages to background URL or inline waitUntil fallback', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 202 }))
    const bgQueue = createNetlifyQueue({
      backgroundUrl: 'https://litekeep.netlify.app/.netlify/functions/queue-background',
      secret: 'hook-secret',
      getEnv: () => ({}),
      fetchImpl,
    })
    await bgQueue.send({ queue: 'feed_queue', payload: { feedId: 'f1' } }, { delaySeconds: 10 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [requestUrl, requestInit] = fetchImpl.mock.calls[0] ?? []
    expect(requestUrl).toBe('https://litekeep.netlify.app/.netlify/functions/queue-background')
    expect(requestInit?.method).toBe('POST')
    expect(new Headers(requestInit?.headers).get('x-queue-webhook-secret')).toBe('hook-secret')

    const tasks: Promise<unknown>[] = []
    const dispatchFn = vi.fn(async () => undefined)
    const inlineQueue = createNetlifyQueue({
      getEnv: () => ({}),
      waitUntil: task => tasks.push(task),
      dispatchFn,
    })
    await inlineQueue.send({ queue: 'feed_queue', payload: { feedId: 'f2' } })
    await Promise.all(tasks)
    expect(dispatchFn).toHaveBeenCalledWith({}, { queue: 'feed_queue', payload: { feedId: 'f2' } }, { attempt: 0 })
  })

  it('serves /api/health via @hono/netlify handle()', async () => {
    const handler = createNetlifyApiHandler({ enableLogging: false })
    const response = await handler(new Request('https://litekeep.netlify.app/api/health'), {})
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'ok',
      message: 'LiteKeep server is working',
    })
  })

  it('guards queue-background requests before parsing body and exports scheduled configs', async () => {
    const unconfigured = await queueBackgroundHandler(
      new Request('https://litekeep.netlify.app/.netlify/functions/queue-background', { method: 'POST' }),
    )
    expect(unconfigured.status).toBe(503)

    process.env.QUEUE_WEBHOOK_SECRET = 'secret-123'
    const unauthorized = await queueBackgroundHandler(
      new Request('https://litekeep.netlify.app/.netlify/functions/queue-background', {
        method: 'POST',
        headers: { 'x-queue-webhook-secret': 'wrong' },
        body: '{}',
      }),
    )
    expect(unauthorized.status).toBe(401)

    const badJson = await queueBackgroundHandler(
      new Request('https://litekeep.netlify.app/.netlify/functions/queue-background', {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-123' },
        body: '{bad',
      }),
    )
    expect(badJson.status).toBe(400)

    expect(hourlyConfig.schedule).toBe('@hourly')
    expect(dailyConfig.schedule).toBe('@daily')
  })
})
