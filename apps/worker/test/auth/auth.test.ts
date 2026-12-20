import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTrustedProxies, getClientIp } from '../../src/middlewares/client-ip'
import { createTestHarness, resetWorkerTestState, signUpAndCreateApiKey } from '../support/app-harness'

describe('auth and client IP middleware', () => {
  beforeEach(async () => {
    await resetWorkerTestState()
  })

  it('assigns admin role to first user, user role to second, and supports session + API key auth', async () => {
    const harness = createTestHarness()
    const first = await signUpAndCreateApiKey(harness, {
      name: 'First Admin',
      email: 'admin@example.com',
      password: 'password1234',
    })
    const second = await signUpAndCreateApiKey(harness, {
      name: 'Second User',
      email: 'user@example.com',
      password: 'password1234',
    })

    expect(first.user.role).toBe('admin')
    expect(second.user.role).toBe('user')

    const sessionRes = await harness.request('/api/auth/get-session', {
      headers: { Cookie: first.cookie },
    })
    expect(sessionRes.status).toBe(200)
    const sessionData = await sessionRes.json<{ user: { email: string } }>()
    expect(sessionData.user.email).toBe('admin@example.com')

    const bearerRes = await harness.request('/api/v1/bookmarks', {
      headers: { Authorization: `Bearer ${first.apiKey}` },
    })
    expect(bearerRes.status).toBe(200)

    const invalidRes = await harness.request('/api/v1/bookmarks', {
      headers: { Authorization: 'Bearer invalid-key' },
    })
    expect(invalidRes.status).toBe(401)
  })

  it('rejects sign-up and mutations in read-only mode', async () => {
    const harness = createTestHarness()
    const user = await signUpAndCreateApiKey(harness, {
      name: 'Reader',
      email: 'reader@example.com',
      password: 'password1234',
    })

    const signUpBlocked = await harness.request(
      '/api/auth/sign-up/email',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({ name: 'Blocked', email: 'blocked@example.com', password: 'password1234' }),
      },
      { READ_ONLY_MODE: 'true' },
    )
    expect(signUpBlocked.status).toBe(403)

    const mutationBlocked = await harness.request(
      '/api/v1/bookmarks',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.apiKey}` },
        body: JSON.stringify({ type: 'text', text: 'Should fail' }),
      },
      { READ_ONLY_MODE: 'true' },
    )
    expect(mutationBlocked.status).toBe(403)
  })

  it('enforces RATE_LIMITER binding on auth login when enabled', async () => {
    const limitMock = vi.fn(async () => ({ success: false }))
    const harness = createTestHarness({
      RATE_LIMITING_ENABLED: 'true',
      RATE_LIMITER: { limit: limitMock },
    })

    const res = await harness.request('/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:8787',
        'CF-Connecting-IP': '203.0.113.10',
      },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'password1234' }),
    })

    expect(res.status).toBe(429)
    expect(limitMock).toHaveBeenCalled()
  })

  it('prioritizes CF-Connecting-IP and falls back to right-to-left X-Forwarded-For walk', () => {
    const proxies = buildTrustedProxies(['private', '198.51.100.0/24'])

    const cfHeaders = new Headers({
      'CF-Connecting-IP': '203.0.113.5',
      'X-Forwarded-For': '192.0.2.1, 10.0.0.1',
    })
    expect(getClientIp(cfHeaders, proxies)).toBe('203.0.113.5')

    const xffHeaders = new Headers({
      'X-Forwarded-For': '192.0.2.42, 198.51.100.9, 10.0.0.2',
    })
    expect(getClientIp(xffHeaders, proxies)).toBe('192.0.2.42')
  })
})
