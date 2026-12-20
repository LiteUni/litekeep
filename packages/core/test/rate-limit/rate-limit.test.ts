import type { TestDB } from '../test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { enforceRateLimit } from '../../src/rate-limit/index'
import { buildTestContext, createTestEnv } from '../test-utils'

const testConfig = {
  name: 'testAction',
  windowMs: 60_000,
  maxRequests: 5,
}

describe('enforceRateLimit', () => {
  const fakeDb = {} as TestDB
  let limitMock: ReturnType<typeof vi.fn<(opts: { key: string }) => Promise<{ success: boolean }>>>

  beforeEach(() => {
    limitMock = vi.fn(async () => ({ success: true }))
  })

  it('skips rate limiting when disabled in config', async () => {
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'false', RATE_LIMITER: { limit: limitMock } })
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'session' }, '1.2.3.4', env)

    await enforceRateLimit(ctx, testConfig)
    expect(limitMock).not.toHaveBeenCalled()
  })

  it('skips rate limiting for internal requests', async () => {
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'true', RATE_LIMITER: { limit: limitMock } })
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'internal' }, '1.2.3.4', env)

    await enforceRateLimit(ctx, testConfig)
    expect(limitMock).not.toHaveBeenCalled()
  })

  it('skips rate limiting when RATE_LIMITER binding is absent', async () => {
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'true', RATE_LIMITER: undefined })
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'session' }, '1.2.3.4', env)

    await enforceRateLimit(ctx, testConfig)
    expect(limitMock).not.toHaveBeenCalled()
  })

  it('uses user identity and config name as rate limit key', async () => {
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'true', RATE_LIMITER: { limit: limitMock } })
    const ctx = buildTestContext(fakeDb, { id: 'user-123', role: 'user' }, { type: 'session' }, '10.0.0.1', env)

    await enforceRateLimit(ctx, testConfig)
    expect(limitMock).toHaveBeenCalledWith({ key: 'user:user-123:testAction' })
  })

  it('falls back to ip identity for anonymous requests', async () => {
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'true', RATE_LIMITER: { limit: limitMock } })
    const ctx = buildTestContext(fakeDb, null, null, '10.0.0.2', env)

    await enforceRateLimit(ctx, testConfig)
    expect(limitMock).toHaveBeenCalledWith({ key: 'ip:10.0.0.2:testAction' })
  })

  it('throws TOO_MANY_REQUESTS when limit is exceeded', async () => {
    limitMock.mockResolvedValue({ success: false })
    const env = createTestEnv({ RATE_LIMITING_ENABLED: 'true', RATE_LIMITER: { limit: limitMock } })
    const ctx = buildTestContext(fakeDb, { id: 'user-123', role: 'user' }, { type: 'session' }, null, env)

    await expect(enforceRateLimit(ctx, testConfig)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      status: 429,
      message: 'Too many requests. Please try again in 60 seconds.',
    })
  })
})
