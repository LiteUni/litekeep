import { describe, expect, it } from 'vitest'
import {
  buildCrawlIdempotencyKey,
  clampQueueDelaySeconds,
  maxQueueDelaySeconds,
  parseQueueEnvelope,
  sendQueueEnvelope,
} from '../../src/queues/index'
import { createTestEnv, createTestQueueSpy } from '../test-utils'

describe('buildCrawlIdempotencyKey', () => {
  it('gives the same key whether a flag is left out or set to its default', () => {
    expect(
      buildCrawlIdempotencyKey({
        bookmarkId: 'b1',
        archiveFullPage: true,
        offlineCopiesOnly: true,
      }),
    ).toBe(
      buildCrawlIdempotencyKey({
        offlineCopiesOnly: true,
        storePdf: false,
        archiveFullPage: true,
        bookmarkId: 'b1',
      }),
    )
  })

  it('gives different keys for different crawls', () => {
    const base = { bookmarkId: 'b1', archiveFullPage: true }
    expect(buildCrawlIdempotencyKey(base)).not.toBe(buildCrawlIdempotencyKey({ ...base, offlineCopiesOnly: true }))
    expect(buildCrawlIdempotencyKey(base)).not.toBe(buildCrawlIdempotencyKey({ ...base, runInference: false }))
  })
})

describe('queue envelopes and delay clamping', () => {
  it('validates discriminated-union envelopes including video_worker_queue and import_batch_queue', () => {
    expect(
      parseQueueEnvelope({ queue: 'video_worker_queue', payload: { bookmarkId: 'b1', url: 'https://example.com' } }),
    ).toEqual({ queue: 'video_worker_queue', payload: { bookmarkId: 'b1', url: 'https://example.com' } })
    expect(parseQueueEnvelope({ queue: 'import_batch_queue', payload: {} })).toEqual({
      queue: 'import_batch_queue',
      payload: {},
    })
    expect(() => parseQueueEnvelope({ queue: 'unknown_queue', payload: {} })).toThrow()
  })

  it('clamps delaySeconds at Cloudflare Queues 12h limit', async () => {
    expect(clampQueueDelaySeconds(undefined)).toBeUndefined()
    expect(clampQueueDelaySeconds(0)).toBeUndefined()
    expect(clampQueueDelaySeconds(1500)).toBe(2)
    expect(clampQueueDelaySeconds(maxQueueDelaySeconds * 1000 + 5000)).toBe(maxQueueDelaySeconds)

    const queueSpy = createTestQueueSpy()
    const env = createTestEnv({ QUEUE: queueSpy })
    await sendQueueEnvelope(env, { queue: 'backup_queue', payload: { userId: 'u1' } }, { delayMs: 86_400_000 })
    expect(queueSpy.send).toHaveBeenCalledWith(
      { queue: 'backup_queue', payload: { userId: 'u1' } },
      { delaySeconds: maxQueueDelaySeconds },
    )
  })
})
