import { createHash } from 'node:crypto'
import { credentialProviderId } from '@liteuni/litekeep-core'
import { getInMemoryDB } from '@liteuni/litekeep-db'
import { accounts, users } from '@liteuni/litekeep-db/schema'
import bcrypt from 'bcryptjs'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createTestServer, ensureTestRuntime, extractCookieHeader } from '../support/app-harness'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

function requestHeaders(origin = 'http://localhost:3000', extra: Record<string, string> = {}) {
  return {
    'Content-Type': 'application/json',
    Origin: origin,
    Host: 'localhost:3000',
    ...extra,
  }
}

describe('authentication and better-auth routes', () => {
  it('assigns admin to the first user, user to the second, and normalizes display names', async () => {
    const { db, signUp, app } = await createTestServer()

    const first = await signUp({
      name: '  First Admin  ',
      email: 'admin@example.com',
      password: 'password123',
    })
    expect(first.response.status).toBe(200)
    expect(first.cookie).toContain('better-auth.session_token=')

    const second = await signUp({
      name: 'Regular User',
      email: 'user@example.com',
      password: 'password123',
    })
    expect(second.response.status).toBe(200)

    const [firstRow, secondRow] = await Promise.all([
      db.query.users.findFirst({ where: eq(users.email, 'admin@example.com') }),
      db.query.users.findFirst({ where: eq(users.email, 'user@example.com') }),
    ])
    expect(firstRow?.name).toBe('First Admin')
    expect(firstRow?.role).toBe('admin')
    expect(firstRow?.bookmarkClickAction).toBe('expand_bookmark_preview')
    expect(secondRow?.role).toBe('user')

    const unsafe = await signUp({
      name: '<script>alert(1)</script>',
      email: 'xss@example.com',
      password: 'password123',
    })
    expect(unsafe.response.status).toBe(400)

    const sessionRes = await app.request('http://localhost:3000/api/auth/get-session', {
      headers: { Cookie: first.cookie },
    })
    expect(sessionRes.status).toBe(200)
    const sessionData = (await sessionRes.json()) as { user: { role: string } }
    expect(sessionData.user.role).toBe('admin')
  })

  it('supports bcryptjs and legacy salted bcrypt password verification and password changes', async () => {
    const { db, app } = await createTestServer()

    const seedHash = await bcrypt.hash('test1234', 10)
    const [seedUser] = await db
      .insert(users)
      .values({
        name: 'Seed User',
        email: 'test1@example.com',
        role: 'admin',
        emailVerified: true,
      })
      .returning()
    await db.insert(accounts).values({
      userId: seedUser.id,
      accountId: seedUser.id,
      providerId: credentialProviderId,
      password: seedHash,
    })

    const legacySalt = 'legacy-salt'
    const legacyHash = `bcrypt-salted:${legacySalt}:${await bcrypt.hash(`oldpass123${legacySalt}`, 10)}`
    const [legacyUser] = await db
      .insert(users)
      .values({
        name: 'Legacy User',
        email: 'legacy@example.com',
        role: 'user',
        emailVerified: true,
      })
      .returning()
    await db.insert(accounts).values({
      userId: legacyUser.id,
      accountId: legacyUser.id,
      providerId: credentialProviderId,
      password: legacyHash,
    })

    const seedLogin = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify({ email: 'test1@example.com', password: 'test1234' }),
    })
    expect(seedLogin.status).toBe(200)

    const legacyLogin = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify({ email: 'legacy@example.com', password: 'oldpass123' }),
    })
    expect(legacyLogin.status).toBe(200)
    const legacyCookie = extractCookieHeader(legacyLogin)

    const changeRes = await app.request('http://localhost:3000/api/auth/change-password', {
      method: 'POST',
      headers: requestHeaders('http://localhost:3000', { Cookie: legacyCookie }),
      body: JSON.stringify({
        currentPassword: 'oldpass123',
        newPassword: 'newpassword123',
        revokeOtherSessions: true,
      }),
    })
    expect(changeRes.status).toBe(200)

    const badOldLogin = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify({ email: 'legacy@example.com', password: 'oldpass123' }),
    })
    expect(badOldLogin.status).toBe(401)

    const newLogin = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify({ email: 'legacy@example.com', password: 'newpassword123' }),
    })
    expect(newLogin.status).toBe(200)
  })

  it('rejects disallowed better-auth endpoints and untrusted origins while allowing forwarded host', async () => {
    const { app, signUp } = await createTestServer()
    const { cookie } = await signUp({
      name: 'Origin Tester',
      email: 'origin@example.com',
      password: 'password123',
    })

    for (const disallowedPath of ['/api/auth/update-user', '/api/auth/delete-user', '/api/auth/list-sessions']) {
      const res = await app.request(`http://localhost:3000${disallowedPath}`, {
        method: 'POST',
        headers: requestHeaders('http://localhost:3000', { Cookie: cookie }),
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(404)
    }

    const evilOriginRes = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: requestHeaders('https://evil.example.com'),
      body: JSON.stringify({ email: 'origin@example.com', password: 'password123' }),
    })
    expect(evilOriginRes.status).toBe(403)

    const forwardedOriginRes = await app.request('http://localhost:3000/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://notes.lan.example',
        Host: '127.0.0.1:3000',
        'X-Forwarded-Host': 'notes.lan.example',
      },
      body: JSON.stringify({ email: 'origin@example.com', password: 'password123' }),
    })
    expect(forwardedOriginRes.status).toBe(200)
  })

  it('enforces config restrictions, oauth provider discovery, and rate limits', async () => {
    await ensureTestRuntime()
    vi.resetModules()

    const mockSecret = createHash('sha256').update('mock-secret').digest('hex')
    vi.doMock('@liteuni/litekeep-shared/config', () => ({
      default: {
        publicUrl: 'http://localhost:3000',
        publicApiUrl: 'http://localhost:3000/api',
        serverVersion: 'test',
        demoMode: undefined,
        degradedMode: false,
        trustedProxies: ['none'],
        maxAssetSizeMb: 50,
        signingSecret: () => mockSecret,
        quotas: { default: { bookmarkLimit: null, assetSizeBytes: null, browserCrawlingEnabled: true } },
        rateLimiting: { enabled: true },
        tracing: { enabled: false, serviceName: 'litekeep' },
        prometheus: { enabled: false, metricsToken: '' },
        email: { smtp: undefined },
        assetStore: { s3: { presignedUrls: false } },
        auth: {
          disableSignups: true,
          disablePasswordAuth: false,
          emailVerificationRequired: false,
          trustedOrigins: ['*'],
          oauth: {
            autoRedirect: false,
            allowDangerousEmailAccountLinking: false,
            wellKnownUrl: 'https://idp.example.com/.well-known/openid-configuration',
            clientId: 'client-123',
            clientSecret: 'secret-123',
            scope: 'openid email profile',
            tokenEndpointAuthMethod: 'client_secret_post',
            name: 'Example SSO',
          },
        },
      },
      clientConfig: {
        publicUrl: 'http://localhost:3000',
        publicApiUrl: 'http://localhost:3000/api',
        demoMode: undefined,
        auth: {
          disableSignups: true,
          disablePasswordAuth: false,
          oauthAutoRedirect: false,
        },
      },
    }))

    const originalFetch = globalThis.fetch
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (targetUrl === 'https://idp.example.com/.well-known/openid-configuration') {
        return new Response(
          JSON.stringify({
            issuer: 'https://idp.example.com',
            authorization_endpoint: 'https://idp.example.com/authorize',
            token_endpoint: 'https://idp.example.com/token',
            userinfo_endpoint: 'https://idp.example.com/userinfo',
            jwks_uri: 'https://idp.example.com/jwks',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return originalFetch(input, init)
    })

    try {
      const [{ createApp: createMockedApp }, { createAuth: createMockedAuth }] = await Promise.all([
        import('../../src/app'),
        import('../../src/auth/better-auth'),
      ])
      const db = getInMemoryDB(true)
      const app = createMockedApp({ db, auth: createMockedAuth(db), disableStatic: true, enableLogging: false })

      const providersRes = await app.request('http://localhost:3000/api/auth/providers')
      expect(providersRes.status).toBe(200)
      expect(await providersRes.json()).toEqual({
        providers: [{ id: 'custom', name: 'Example SSO' }],
      })

      const configRes = await app.request('http://localhost:3000/api/v1/config')
      expect(configRes.status).toBe(200)
      const configBody = (await configRes.json()) as { oauthProviders: { id: string; name: string }[] }
      expect(configBody.oauthProviders).toEqual([{ id: 'custom', name: 'Example SSO' }])

      const socialRes = await app.request('http://localhost:3000/api/auth/sign-in/social', {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify({ provider: 'custom', callbackURL: '/dashboard' }),
      })
      expect(socialRes.status).toBe(200)
      const socialBody = (await socialRes.json()) as { url?: string; redirect?: boolean }
      expect(socialBody.redirect).toBe(true)
      expect(socialBody.url).toContain('https://idp.example.com/authorize')

      const blockedSignup = await app.request('http://localhost:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify({ name: 'Blocked', email: 'blocked@example.com', password: 'password123' }),
      })
      expect(blockedSignup.status).toBe(403)

      let limitedStatus = 0
      for (let attempt = 0; attempt < 11; attempt++) {
        const res = await app.request('http://localhost:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: requestHeaders('http://localhost:3000', { 'X-Forwarded-For': '198.51.100.42' }),
          body: JSON.stringify({ email: 'nobody@example.com', password: 'wrongpassword' }),
        })
        limitedStatus = res.status
      }
      expect(limitedStatus).toBe(429)
    } finally {
      fetchSpy.mockRestore()
      vi.doUnmock('@liteuni/litekeep-shared/config')
      vi.resetModules()
    }
  })
})
