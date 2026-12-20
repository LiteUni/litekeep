import type { RedisRateLimitStore } from './index'
import { describe, expect, it, vi } from 'vitest'
import { RedisRateLimiter } from './index'

function createFakeRedisClient() {
  const counts = new Map<string, number>()

  const evalFn = vi.fn(async (_script: string, options: { keys?: string[]; arguments?: string[] } = {}) => {
    const key = options.keys?.[0] ?? ''
    const points = Number(options.arguments?.[0] ?? 1)
    const secDuration = Number(options.arguments?.[1] ?? 0)
    const next = (counts.get(key) ?? 0) + points
    counts.set(key, next)
    return [next, secDuration * 1000]
  })

  const delFn = vi.fn(async (keyOrKeys: string | string[]) => {
    const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys]
    let deleted = 0
    for (const key of keys) {
      if (counts.delete(key)) {
        deleted++
      }
    }
    return deleted
  })

  const scanFn = vi.fn(async () => ({
    cursor: '0',
    keys: [...counts.keys()],
  }))

  const closeFn = vi.fn(async () => undefined)

  const client: RedisRateLimitStore = {
    isOpen: true,
    eval: evalFn,
    del: delFn,
    scan: scanFn,
    close: closeFn,
  }

  return { client, counts, evalFn, delFn, scanFn, closeFn }
}

describe('redisRateLimiter unit', () => {
  const config = { name: 'api', windowMs: 60_000, maxRequests: 2 }

  it('uses ratelimit:v1:<name>:<key> and blocks above maxRequests', async () => {
    const { client, evalFn } = createFakeRedisClient()
    const limiter = new RedisRateLimiter(client)

    expect(await limiter.checkRateLimit(config, 'user1')).toEqual({ allowed: true })
    expect(await limiter.checkRateLimit(config, 'user1')).toEqual({ allowed: true })
    expect(await limiter.checkRateLimit(config, 'user1')).toEqual({ allowed: false, resetInSeconds: 60 })
    expect(evalFn).toHaveBeenCalledWith(expect.any(String), {
      keys: ['ratelimit:v1:api:user1'],
      arguments: ['1', '60', '2', '60'],
    })
  })

  it('fails open when Redis errors', async () => {
    const { client, evalFn } = createFakeRedisClient()
    evalFn.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const limiter = new RedisRateLimiter(client)

    expect(await limiter.checkRateLimit(config, 'user1')).toEqual({ allowed: true })
  })

  it('resets a key, clears prefixed keys, and disconnects when open', async () => {
    const { client, counts, closeFn } = createFakeRedisClient()
    const limiter = new RedisRateLimiter(client)

    await limiter.checkRateLimit(config, 'user1')
    await limiter.checkRateLimit(config, 'user2')
    expect(counts.size).toBe(2)

    await limiter.reset(config, 'user1')
    expect(counts.has('ratelimit:v1:api:user1')).toBe(false)
    expect(counts.has('ratelimit:v1:api:user2')).toBe(true)

    await limiter.clear()
    expect(counts.size).toBe(0)

    await limiter.disconnect()
    expect(closeFn).toHaveBeenCalledTimes(1)
  })
})
