import { createRequestContext } from '@liteuni/litekeep-core'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { createRateLimitMiddleware } from '../../src/middlewares/rate-limit'
import { createTestServer } from '../support/app-harness'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

describe('auth, api-key scopes, and rate-limit middlewares', () => {
  it('enforces api key scopes and falls back from invalid bearer token to session cookie', async () => {
    const { app, signUp } = await createTestServer()
    const { cookie } = await signUp({
      name: 'Scope User',
      email: 'scope@example.com',
      password: 'password123',
    })

    const unauthRes = await app.request('http://localhost:3000/api/v1/bookmarks')
    expect(unauthRes.status).toBe(401)
    expect(await unauthRes.json()).toMatchObject({ code: 'UNAUTHORIZED' })

    const createKeyRes = await app.request('http://localhost:3000/api/v1/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'ReadOnly', scopes: ['bookmarks:read'] }),
    })
    expect(createKeyRes.status).toBe(201)
    const { key } = (await createKeyRes.json()) as { key: string }

    const readOk = await app.request('http://localhost:3000/api/v1/bookmarks', {
      headers: { Authorization: `Bearer ${key}` },
    })
    expect(readOk.status).toBe(200)

    const writeDenied = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ type: 'text', text: 'Blocked write' }),
    })
    expect(writeDenied.status).toBe(403)

    const adminDenied = await app.request('http://localhost:3000/api/v1/admin/stats', {
      headers: { Authorization: `Bearer ${key}` },
    })
    expect(adminDenied.status).toBe(403)

    const fallbackSession = await app.request('http://localhost:3000/api/v1/users/me', {
      headers: { Authorization: 'Bearer ak2_invalid_token', Cookie: cookie },
    })
    expect(fallbackSession.status).toBe(200)
  })

  it('rejects requests once rate limit budget is exceeded', async () => {
    vi.resetModules()
    const checkRateLimit = vi
      .fn()
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, resetInSeconds: 42 })

    vi.doMock('@liteuni/litekeep-shared/config', () => ({
      default: { rateLimiting: { enabled: true } },
    }))
    vi.doMock('@liteuni/litekeep-shared/ratelimiting', async importOriginal => {
      const actual = await importOriginal<typeof import('@liteuni/litekeep-shared/ratelimiting')>()
      return {
        ...actual,
        getRateLimitClient: async () => ({ checkRateLimit, reset: vi.fn(), clear: vi.fn() }),
      }
    })

    try {
      const { createRateLimitMiddleware: createMockedRateLimit } = await import('../../src/middlewares/rate-limit')
      const { handleAppError } = await import('../../src/middlewares/error-handler')
      const app = new Hono<{ Variables: { ctx: ReturnType<typeof createRequestContext> } }>()
        .onError(handleAppError)
        .use('*', async (c, next) => {
          c.set('ctx', createRequestContext({ ip: '203.0.113.5' }))
          await next()
        })
        .get('/limited', createMockedRateLimit({ name: 'test.limit', windowMs: 60_000, maxRequests: 1 }), c =>
          c.json({ ok: true }),
        )

      const first = await app.request('http://localhost:3000/limited')
      const second = await app.request('http://localhost:3000/limited')
      expect(first.status).toBe(200)
      expect(second.status).toBe(429)
      expect(checkRateLimit).toHaveBeenCalledTimes(2)
    } finally {
      vi.doUnmock('@liteuni/litekeep-shared/config')
      vi.doUnmock('@liteuni/litekeep-shared/ratelimiting')
      vi.resetModules()
    }
  })

  it('bypasses rate limiting when disabled in config', async () => {
    const app = new Hono<{ Variables: { ctx: ReturnType<typeof createRequestContext> } }>()
      .use('*', async (c, next) => {
        c.set('ctx', createRequestContext({ ip: '203.0.113.5' }))
        await next()
      })
      .get('/open', createRateLimitMiddleware({ name: 'test.open', windowMs: 60_000, maxRequests: 1 }), c =>
        c.json({ ok: true }),
      )

    const res = await app.request('http://localhost:3000/open')
    expect(res.status).toBe(200)
  })
})
