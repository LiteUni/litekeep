import { indexBookmarkFts } from '@liteuni/litekeep-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestHarness, resetWorkerTestState, signUpAndCreateApiKey } from '../support/app-harness'

// Valid 1x1 PNG (67 bytes)
const samplePngBytes = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  char => char.charCodeAt(0),
)

describe('worker HTTP API routes', () => {
  beforeEach(async () => {
    await resetWorkerTestState()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serves health, version, config, well-known, and SPA fallback via ASSETS', async () => {
    const harness = createTestHarness({ SERVER_VERSION: '1.2.3-serverless' })

    const health = await harness.request('/api/health')
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ status: 'ok' })

    const version = await harness.request('/api/version')
    expect(version.status).toBe(200)
    expect(await version.json()).toEqual({ version: '1.2.3-serverless' })

    const defaultVersion = await createTestHarness().request('/api/version')
    expect(defaultVersion.status).toBe(200)
    expect(await defaultVersion.json()).toEqual({ version: '0.1.0' })

    const config = await harness.request('/api/v1/config')
    expect(config.status).toBe(200)
    expect(await config.json()).toMatchObject({ publicUrl: 'http://localhost:8787', oauthProviders: [] })

    const catalog = await harness.request('/.well-known/api-catalog')
    expect(catalog.status).toBe(200)
    expect(catalog.headers.get('content-type')).toContain('application/linkset+json')

    const security = await harness.request('/.well-known/security.txt')
    expect(security.status).toBe(200)
    expect(await security.text()).toContain('Contact: mailto:security@litekeep.app')

    const spa = await harness.request('/dashboard/bookmarks')
    expect(spa.status).toBe(200)
    expect(await spa.text()).toContain('SPA Shell')

    const apiMissing = await harness.request('/api/does-not-exist')
    expect(apiMissing.status).toBe(404)
    expect(await apiMissing.json()).toMatchObject({ code: 'NOT_FOUND' })
  })

  it('handles bookmarks, search (including punctuation), lists, RSS, tags, and highlights', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Owner',
      email: 'owner@example.com',
      password: 'password1234',
    })
    const headers = { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' }

    const createBookmarkRes = await harness.request('/api/v1/bookmarks', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'text',
        title: 'Cloudflare Workers Notes',
        text: 'Zero servers, D1 FTS5, and foo-bar:baz c++ queries',
      }),
    })
    expect(createBookmarkRes.status).toBe(201)
    const bookmark = await createBookmarkRes.json<{ id: string }>()

    await indexBookmarkFts(harness.env.DB, {
      id: bookmark.id,
      userId: auth.user.id,
      title: 'Cloudflare Workers Notes',
      content: 'Zero servers, D1 FTS5, and foo-bar:baz c++ queries',
      tags: ['serverless'],
      createdAt: new Date().toISOString(),
    })

    const searchRes = await harness.request('/api/v1/bookmarks/search?q=serverless', { headers })
    expect(searchRes.status).toBe(200)
    const searchBody = await searchRes.json<{ bookmarks: { id: string }[] }>()
    expect(searchBody.bookmarks.map(b => b.id)).toContain(bookmark.id)

    for (const query of ['foo-bar:baz', 'c++', '"unclosed']) {
      const punctRes = await harness.request(`/api/v1/bookmarks/search?q=${encodeURIComponent(query)}`, { headers })
      expect(punctRes.status).toBe(200)
    }

    const createTagRes = await harness.request('/api/v1/tags', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'edge' }),
    })
    expect(createTagRes.status).toBe(201)
    const tag = await createTagRes.json<{ id: string }>()

    const attachTagRes = await harness.request(`/api/v1/bookmarks/${bookmark.id}/tags`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ tags: [{ tagId: tag.id }] }),
    })
    expect(attachTagRes.status).toBe(200)

    const highlightRes = await harness.request('/api/v1/highlights', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        bookmarkId: bookmark.id,
        startOffset: 0,
        endOffset: 12,
        text: 'Zero servers',
        color: 'yellow',
        note: null,
      }),
    })
    expect(highlightRes.status).toBe(201)

    const listRes = await harness.request('/api/v1/lists', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Public List', icon: '📚' }),
    })
    expect(listRes.status).toBe(201)
    const list = await listRes.json<{ id: string }>()

    const publishRes = await harness.request(`/api/v1/lists/${list.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ public: true }),
    })
    expect(publishRes.status).toBe(200)

    const addToListRes = await harness.request(`/api/v1/lists/${list.id}/bookmarks/${bookmark.id}`, {
      method: 'PUT',
      headers,
    })
    expect(addToListRes.status).toBe(204)

    const rssRes = await harness.request(`/api/v1/rss/lists/${list.id}`)
    expect(rssRes.status).toBe(200)
    expect(rssRes.headers.get('content-type')).toContain('application/rss+xml')
  })

  it('uploads assets directly to R2 and serves full, 206 byte-range, 416, and signed public responses', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Asset User',
      email: 'assets@example.com',
      password: 'password1234',
    })

    const form = new FormData()
    form.set('file', new File([samplePngBytes], 'pixel.png', { type: 'image/png' }))
    const uploadRes = await harness.request('/api/v1/assets', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.apiKey}` },
      body: form,
    })
    expect(uploadRes.status).toBe(201)
    const uploaded = await uploadRes.json<{ assetId: string; size: number }>()
    expect(uploaded.size).toBe(samplePngBytes.byteLength)

    const fullRes = await harness.request(`/api/v1/assets/${uploaded.assetId}`, {
      headers: { Authorization: `Bearer ${auth.apiKey}` },
    })
    expect(fullRes.status).toBe(200)
    expect(new Uint8Array(await fullRes.arrayBuffer())).toEqual(samplePngBytes)

    const rangeRes = await harness.request(`/api/v1/assets/${uploaded.assetId}`, {
      headers: { Authorization: `Bearer ${auth.apiKey}`, Range: 'bytes=0-15' },
    })
    expect(rangeRes.status).toBe(206)
    expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-15/${samplePngBytes.byteLength}`)
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(samplePngBytes.slice(0, 16))

    const badRangeRes = await harness.request(`/api/v1/assets/${uploaded.assetId}`, {
      headers: { Authorization: `Bearer ${auth.apiKey}`, Range: 'bytes=999-1000' },
    })
    expect(badRangeRes.status).toBe(416)

    const signedRes = await harness.request(`/api/v1/assets/${uploaded.assetId}/signed-url`, {
      headers: { Authorization: `Bearer ${auth.apiKey}` },
    })
    expect(signedRes.status).toBe(200)
    const signedBody = await signedRes.json<{ signedUrl: string }>()
    const signedUrlPath = signedBody.signedUrl.replace(/^http:\/\/localhost:8787/, '')

    const publicRes = await harness.request(signedUrlPath)
    expect(publicRes.status).toBe(200)
    expect(publicRes.headers.get('cache-control')).toBe('public, max-age=3600, s-maxage=86400, immutable')
    const publicEtag = publicRes.headers.get('etag')
    expect(publicEtag).toBeTruthy()
    expect(new Uint8Array(await publicRes.arrayBuffer())).toEqual(samplePngBytes)

    const publicNotModified = await harness.request(signedUrlPath, {
      headers: { 'If-None-Match': publicEtag! },
    })
    expect(publicNotModified.status).toBe(304)

    const invalidSignedRes = await harness.request(`/api/public/assets/${uploaded.assetId}?token=invalid`)
    expect(invalidSignedRes.status).toBe(403)
  })

  it('returns ETag, Cache-Control, and 304 Not Modified on cacheable HTTP endpoints', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Cache User',
      email: 'cache@example.com',
      password: 'password1234',
    })
    const headers = { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' }

    const configRes = await harness.request('/api/v1/config')
    expect(configRes.status).toBe(200)
    expect(configRes.headers.get('cache-control')).toBe('public, max-age=60, stale-while-revalidate=300')
    const configEtag = configRes.headers.get('etag')
    expect(configEtag).toBeTruthy()
    expect((await harness.request('/api/v1/config', { headers: { 'If-None-Match': `W/${configEtag}` } })).status).toBe(
      304,
    )

    const form = new FormData()
    form.set('file', new File([samplePngBytes], 'cached.png', { type: 'image/png' }))
    const uploadRes = await harness.request('/api/v1/assets', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.apiKey}` },
      body: form,
    })
    const uploaded = await uploadRes.json<{ assetId: string }>()
    const assetRes = await harness.request(`/api/v1/assets/${uploaded.assetId}`, {
      headers: { Authorization: `Bearer ${auth.apiKey}` },
    })
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    const assetEtag = assetRes.headers.get('etag')
    expect(assetEtag).toBeTruthy()
    expect(
      (
        await harness.request(`/api/v1/assets/${uploaded.assetId}`, {
          headers: { Authorization: `Bearer ${auth.apiKey}`, 'If-None-Match': assetEtag! },
        })
      ).status,
    ).toBe(304)

    const bmRes = await harness.request('/api/v1/bookmarks', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'text', title: 'Readable', text: 'Cacheable content body' }),
    })
    const bookmark = await bmRes.json<{ id: string }>()
    const contentRes = await harness.request(`/api/v1/bookmarks/${bookmark.id}/content`, { headers })
    expect(contentRes.status).toBe(200)
    expect(contentRes.headers.get('cache-control')).toBe('private, no-cache')
    const contentEtag = contentRes.headers.get('etag')
    expect(contentEtag).toBeTruthy()
    expect(
      (
        await harness.request(`/api/v1/bookmarks/${bookmark.id}/content`, {
          headers: { ...headers, 'If-None-Match': contentEtag! },
        })
      ).status,
    ).toBe(304)

    const listRes = await harness.request('/api/v1/lists', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Cached List', icon: '⚡' }),
    })
    const list = await listRes.json<{ id: string }>()
    await harness.request(`/api/v1/lists/${list.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ public: true }),
    })

    const publicListRes = await harness.request(`/api/public/lists/${list.id}`)
    expect(publicListRes.status).toBe(200)
    expect(publicListRes.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
    )
    const publicListEtag = publicListRes.headers.get('etag')
    expect(publicListEtag).toBeTruthy()
    expect(
      (await harness.request(`/api/public/lists/${list.id}`, { headers: { 'If-None-Match': publicListEtag! } })).status,
    ).toBe(304)

    const rssRes = await harness.request(`/api/v1/rss/lists/${list.id}`)
    expect(rssRes.status).toBe(200)
    expect(rssRes.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300, stale-while-revalidate=600')
    const rssEtag = rssRes.headers.get('etag')
    expect(rssEtag).toBeTruthy()
    expect(
      (await harness.request(`/api/v1/rss/lists/${list.id}`, { headers: { 'If-None-Match': rssEtag! } })).status,
    ).toBe(304)
  })

  it('supports backups, feeds, rules, prompts, webhooks, import sessions, invites, and admin endpoints', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Admin',
      email: 'ops@example.com',
      password: 'password1234',
    })
    const headers = { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' }

    const backupRes = await harness.request('/api/v1/backups', { method: 'POST', headers })
    expect(backupRes.status).toBe(201)

    const feedRes = await harness.request('/api/v1/feeds', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Tech Feed', url: 'https://example.com/feed.xml' }),
    })
    expect(feedRes.status).toBe(201)

    const promptRes = await harness.request('/api/v1/prompts', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'Use short lowercase tags', appliesTo: 'text' }),
    })
    expect(promptRes.status).toBe(201)

    const webhookRes = await harness.request('/api/v1/webhooks', {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: 'https://example.com/hook', events: ['created'] }),
    })
    expect(webhookRes.status).toBe(201)

    const ruleRes = await harness.request('/api/v1/rules', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Auto Favorite',
        description: null,
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'urlContains', str: 'example.com' },
        actions: [{ type: 'favouriteBookmark' }],
      }),
    })
    expect(ruleRes.status).toBe(201)

    const importRes = await harness.request('/api/v1/import-sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Test Import', totalBookmarks: 1 }),
    })
    expect(importRes.status).toBe(201)

    const invitesRes = await harness.request('/api/v1/invites', { headers })
    expect(invitesRes.status).toBe(200)

    const statsRes = await harness.request('/api/v1/admin/stats', { headers })
    expect(statsRes.status).toBe(200)
    const connectionsRes = await harness.request('/api/v1/admin/connections', { headers })
    expect(connectionsRes.status).toBe(200)
    const connectionsText = await connectionsRes.text()
    expect(connectionsText).toContain('Cloudflare D1 FTS5')
    expect(connectionsText).toContain('Cloudflare Queues')
    expect(connectionsText).toContain('Cloudflare R2')
  })

  it('reports external CDP browser provider names and probes /json/version on admin connections', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Admin',
      email: 'cdp-admin@example.com',
      password: 'password1234',
    })
    const headers = { Authorization: `Bearer ${auth.apiKey}` }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://cdp.example.com/browser/json/version') {
        return new Response(JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('unavailable', { status: 503 })
    })

    const browserlessRes = await harness.request(
      '/api/v1/admin/connections',
      { headers },
      { BROWSER_WEBSOCKET_URL: 'wss://chrome.browserless.io?token=test' },
    )
    expect(browserlessRes.status).toBe(200)
    expect(await browserlessRes.json<{ browser: unknown }>()).toMatchObject({
      browser: { configured: true, connected: true, pluginName: 'Browserless' },
    })

    const browserbaseRes = await harness.request(
      '/api/v1/admin/connections',
      { headers },
      { BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com?apiKey=test' },
    )
    expect(browserbaseRes.status).toBe(200)
    expect(await browserbaseRes.json<{ browser: unknown }>()).toMatchObject({
      browser: { configured: true, connected: true, pluginName: 'Browserbase' },
    })
    expect(fetchSpy).not.toHaveBeenCalled()

    const webOkRes = await harness.request(
      '/api/v1/admin/connections',
      { headers },
      { BROWSER_WEB_URL: 'https://cdp.example.com/browser' },
    )
    expect(webOkRes.status).toBe(200)
    expect(await webOkRes.json<{ browser: unknown }>()).toMatchObject({
      browser: { configured: true, connected: true, pluginName: 'CDP (cdp.example.com)' },
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const webFailRes = await harness.request(
      '/api/v1/admin/connections',
      { headers },
      { BROWSER_WEB_URL: 'https://down.example.com/browser' },
    )
    expect(webFailRes.status).toBe(200)
    expect(await webFailRes.json<{ browser: unknown }>()).toMatchObject({
      browser: {
        configured: true,
        connected: false,
        pluginName: 'CDP (down.example.com)',
        error: 'CDP discovery failed (503)',
      },
    })
  })
})
