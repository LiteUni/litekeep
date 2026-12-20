import { handle } from '@hono/vercel'
import { resolveQueueConfig, resolveStorageConfig } from '@liteuni/litekeep-shared/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveVercelEnv } from '../src/env/resolve-env'
import { createVercelApp } from '../src/index'
import { createVercelQueue, createWaitUntilQueue } from '../src/queue/vercel-queue'

describe('vercel environment, queues, and hono adapter', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('derives origin, binds Vercel Blob unless S3_ENDPOINT is set, and selects queue mode', () => {
    const localEnv = resolveVercelEnv({
      VERCEL_URL: 'preview.vercel.app',
      BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_123',
    })
    expect(localEnv.PUBLIC_URL).toBe('https://preview.vercel.app')
    expect(localEnv.API_URL).toBe('https://preview.vercel.app')
    expect(resolveStorageConfig(localEnv)?.providerName).toBe('Vercel Blob')
    expect(resolveQueueConfig(localEnv)?.providerName).toBe('Vercel Background (waitUntil)')

    const prodEnv = resolveVercelEnv({
      VERCEL: '1',
      VERCEL_PROJECT_PRODUCTION_URL: 'litekeep.example.com',
      S3_ENDPOINT: 'https://s3.example.com',
      S3_BUCKET: 'assets',
      S3_ACCESS_KEY_ID: 'ak',
      S3_SECRET_ACCESS_KEY: 'sk',
      BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_123',
    })
    expect(prodEnv.PUBLIC_URL).toBe('https://litekeep.example.com')
    expect(resolveStorageConfig(prodEnv)?.providerName).toBe('S3')
    expect(resolveQueueConfig(prodEnv)?.providerName).toBe('Vercel Queues')
  })

  it('wraps Vercel Queues send, waitUntil fallback, and consumer dispatch', async () => {
    const sendFn = vi.fn(async (_topic: string, _payload: unknown, _options?: { delaySeconds?: number }) => ({
      messageId: 'msg-1',
    }))
    const queue = createVercelQueue({ topic: 'custom-topic', sendFn })
    await queue.send({ queue: 'feed_queue', payload: { feedId: 'f1' } }, { delaySeconds: 15 })
    expect(sendFn).toHaveBeenCalledWith(
      'custom-topic',
      { queue: 'feed_queue', payload: { feedId: 'f1' } },
      { delaySeconds: 15 },
    )

    const scheduledTasks: Promise<unknown>[] = []
    const dispatchFn = vi.fn(async () => undefined)
    const fallbackQueue = createWaitUntilQueue({
      getEnv: () => ({}),
      waitUntilFn: task => scheduledTasks.push(task),
      dispatchFn,
    })
    await fallbackQueue.send({ queue: 'feed_queue', payload: { feedId: 'f2' } })
    await Promise.all(scheduledTasks)
    expect(dispatchFn).toHaveBeenCalledWith({}, { queue: 'feed_queue', payload: { feedId: 'f2' } }, { attempt: 0 })
  })

  it('serves /api/health through @hono/vercel handle()', async () => {
    const handler = handle(createVercelApp({ enableLogging: false }))
    const response = await handler(new Request('https://litekeep.example.com/api/health'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'ok',
      message: 'LiteKeep server is working',
    })
  })
})
