import type { TestDB } from '../test-utils'
import serverConfig from '@liteuni/litekeep-shared/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enforceRateLimit } from '../../src/rate-limit/index'
import { buildTestContext } from '../test-utils'

const { checkRateLimitMock, getRateLimitClientMock } = vi.hoisted(() => ({
  checkRateLimitMock: vi.fn(),
  getRateLimitClientMock: vi.fn(),
}))

vi.mock('@liteuni/litekeep-shared/ratelimiting', async importOriginal => {
  const actual = await importOriginal<typeof import('@liteuni/litekeep-shared/ratelimiting')>()
  return {
    ...actual,
    getRateLimitClient: getRateLimitClientMock,
  }
})

const testConfig = {
  name: 'testAction',
  windowMs: 60_000,
  maxRequests: 5,
}

describe('enforceRateLimit', () => {
  const fakeDb = {} as TestDB
  const originalEnabled = serverConfig.rateLimiting.enabled

  beforeEach(() => {
    vi.clearAllMocks()
    serverConfig.rateLimiting.enabled = true
    getRateLimitClientMock.mockResolvedValue({
      checkRateLimit: checkRateLimitMock,
    })
    checkRateLimitMock.mockResolvedValue({ allowed: true, resetInSeconds: 0 })
  })

  afterEach(() => {
    serverConfig.rateLimiting.enabled = originalEnabled
  })

  it('skips rate limiting when disabled in config', async () => {
    serverConfig.rateLimiting.enabled = false
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'session' }, '1.2.3.4')

    await enforceRateLimit(ctx, testConfig)
    expect(getRateLimitClientMock).not.toHaveBeenCalled()
    expect(checkRateLimitMock).not.toHaveBeenCalled()
  })

  it('skips rate limiting for internal requests', async () => {
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'internal' }, '1.2.3.4')

    await enforceRateLimit(ctx, testConfig)
    expect(checkRateLimitMock).not.toHaveBeenCalled()
  })

  it('skips rate limiting when rate limit client is unavailable', async () => {
    getRateLimitClientMock.mockResolvedValue(null)
    const ctx = buildTestContext(fakeDb, { id: 'u1', role: 'user' }, { type: 'session' })

    await enforceRateLimit(ctx, testConfig)
    expect(checkRateLimitMock).not.toHaveBeenCalled()
  })

  it('uses user identity and config name as rate limit key', async () => {
    const ctx = buildTestContext(fakeDb, { id: 'user-123', role: 'user' }, { type: 'session' }, '10.0.0.1')

    await enforceRateLimit(ctx, testConfig)
    expect(checkRateLimitMock).toHaveBeenCalledWith(testConfig, 'user:user-123:testAction')
  })

  it('falls back to ip identity for anonymous requests', async () => {
    const ctx = buildTestContext(fakeDb, null, null, '10.0.0.2')

    await enforceRateLimit(ctx, testConfig)
    expect(checkRateLimitMock).toHaveBeenCalledWith(testConfig, 'ip:10.0.0.2:testAction')
  })

  it('throws TOO_MANY_REQUESTS when limit is exceeded', async () => {
    checkRateLimitMock.mockResolvedValue({ allowed: false, resetInSeconds: 42 })
    const ctx = buildTestContext(fakeDb, { id: 'user-123', role: 'user' }, { type: 'session' })

    await expect(enforceRateLimit(ctx, testConfig)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      status: 429,
      message: 'Too many requests. Please try again in 42 seconds.',
    })
  })
})
