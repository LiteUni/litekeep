import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHttpQueue, resolveQueue, sendQueueEnvelope, verifyQueueWebhookSecret } from '../../src/queues/index'
import { createTestEnv, createTestQueueSpy } from '../test-utils'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createHttpQueue', () => {
  it('sends JSON POST with auth, webhook secret, and delay headers', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('ok', { status: 202 }))
    const queue = createHttpQueue({
      endpointUrl: 'https://queue.example.com/v2/publish',
      authToken: 'publish-token',
      webhookSecret: 'hook-secret',
      headers: { 'X-Custom': 'value' },
      fetchImpl: fetchMock,
    })

    await queue.send({ queue: 'backup_queue', payload: { userId: 'u1' } }, { delaySeconds: 45 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://queue.example.com/v2/publish')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify({ queue: 'backup_queue', payload: { userId: 'u1' } }))

    const headers = new Headers(init?.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('authorization')).toBe('Bearer publish-token')
    expect(headers.get('x-queue-webhook-secret')).toBe('hook-secret')
    expect(headers.get('upstash-forward-x-queue-webhook-secret')).toBe('hook-secret')
    expect(headers.get('x-queue-delay-seconds')).toBe('45')
    expect(headers.get('upstash-delay')).toBe('45s')
    expect(headers.get('x-custom')).toBe('value')
  })

  it('keeps custom authorization headers and omits delay headers when delay is absent or zero', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 }))
    const queue = createHttpQueue({
      endpointUrl: 'https://queue.example.com/publish',
      authToken: 'fallback-token',
      headers: { authorization: 'Basic abc123' },
      fetchImpl: fetchMock,
    })

    await queue.send({ hello: 'world' }, { delaySeconds: 0 })

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    expect(headers.get('authorization')).toBe('Basic abc123')
    expect(headers.has('x-queue-webhook-secret')).toBe(false)
    expect(headers.has('upstash-forward-x-queue-webhook-secret')).toBe(false)
    expect(headers.has('x-queue-delay-seconds')).toBe(false)
    expect(headers.has('upstash-delay')).toBe(false)
  })

  it('dispatches sendBatch across iterables with per-message delays', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 }))
    const queue = createHttpQueue({
      endpointUrl: 'https://queue.example.com/publish',
      headers: {},
      fetchImpl: fetchMock,
    })

    function* messages() {
      yield { body: { id: 1 } }
      yield { body: { id: 2 }, delaySeconds: 12 }
    }

    await queue.sendBatch(messages())

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers)
    const secondHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers)
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ id: 1 }))
    expect(firstHeaders.has('x-queue-delay-seconds')).toBe(false)
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ id: 2 }))
    expect(secondHeaders.get('x-queue-delay-seconds')).toBe('12')
    expect(secondHeaders.get('upstash-delay')).toBe('12s')
  })

  it('throws a descriptive error on non-2xx responses', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('quota exceeded', { status: 429, statusText: 'Too Many Requests' }),
    )
    const queue = createHttpQueue({
      endpointUrl: 'https://queue.example.com/publish',
      headers: {},
      fetchImpl: fetchMock,
    })

    await expect(queue.send({ id: 1 })).rejects.toThrow(
      'HTTP queue request failed (429 Too Many Requests): quota exceeded',
    )
  })
})

describe('sendQueueEnvelope routing', () => {
  it('prefers QUEUE_HTTP_URL over env.QUEUE', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('ok', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const queueSpy = createTestQueueSpy()
    const env = createTestEnv({
      QUEUE: queueSpy,
      QUEUE_HTTP_URL: 'https://queue.example.com/publish',
      QUEUE_AUTH_TOKEN: 'env-token',
      QUEUE_WEBHOOK_SECRET: 'env-secret',
    })

    await sendQueueEnvelope(env, { queue: 'backup_queue', payload: { userId: 'u1' } }, { delayMs: 2500 })

    expect(queueSpy.send).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://queue.example.com/publish')
    expect(init?.body).toBe(JSON.stringify({ queue: 'backup_queue', payload: { userId: 'u1' } }))
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer env-token')
    expect(headers.get('x-queue-webhook-secret')).toBe('env-secret')
    expect(headers.get('x-queue-delay-seconds')).toBe('3')
  })

  it('throws when neither QUEUE_HTTP_URL nor env.QUEUE is configured', () => {
    const env = createTestEnv({ QUEUE: undefined, QUEUE_HTTP_URL: undefined })
    expect(() => resolveQueue(env)).toThrow('Queue is not configured: set QUEUE_HTTP_URL or bind QUEUE')
  })
})

describe('verifyQueueWebhookSecret', () => {
  it('matches identical secrets and rejects mismatches or empty values', async () => {
    expect(await verifyQueueWebhookSecret('s3cr3t-value', 's3cr3t-value')).toBe(true)
    expect(await verifyQueueWebhookSecret('s3cr3t-value', 's3cr3t-valuX')).toBe(false)
    expect(await verifyQueueWebhookSecret('s3cr3t-value', 'short')).toBe(false)
    expect(await verifyQueueWebhookSecret('short', 's3cr3t-value')).toBe(false)
    expect(await verifyQueueWebhookSecret('', '')).toBe(false)
    expect(await verifyQueueWebhookSecret('secret', '')).toBe(false)
  })
})
