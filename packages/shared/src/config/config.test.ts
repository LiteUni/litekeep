import type { FetcherBinding, LitekeepEnv } from './env'
import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import {
  buildClientConfig,
  detectCdpProviderName,
  discoverCdpWebSocketTarget,
  isBrowserConfigured,
  parseServerConfig,
  prepareCdpFetchTarget,
  resolveBrowserConfig,
} from './config'

describe('parseServerConfig embedding dimensions and provider selection', () => {
  it('defaults to 768 when Workers AI is the active embedding provider', () => {
    const config = parseServerConfig({ AI: { run: async () => ({}) } })
    expect(config.embedding.hasOpenAiConfig).toBe(false)
    expect(config.embedding.dimensions).toBe(768)
    expect(config.embedding.textModel).toBe('text-embedding-3-small')
  })

  it('does not treat a custom OPENAI_BASE_URL without EMBEDDING_* as OpenAI embeddings', () => {
    const withAi = parseServerConfig({
      AI: { run: async () => ({}) },
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
    })
    expect(withAi.embedding.hasOpenAiConfig).toBe(false)
    expect(withAi.embedding.isConfigured).toBe(true)
    expect(withAi.embedding.dimensions).toBe(768)

    const withoutAi = parseServerConfig({
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
    })
    expect(withoutAi.embedding.hasOpenAiConfig).toBe(false)
    expect(withoutAi.embedding.isConfigured).toBe(false)
  })

  it('enables OpenAI embeddings for default OpenAI or explicit EMBEDDING_* config', () => {
    const defaultOpenAi = parseServerConfig({ AI: { run: async () => ({}) }, OPENAI_API_KEY: 'sk-test' })
    expect(defaultOpenAi.embedding.hasOpenAiConfig).toBe(true)
    expect(defaultOpenAi.embedding.dimensions).toBe(1536)

    const explicitModel = parseServerConfig({
      AI: { run: async () => ({}) },
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
      EMBEDDING_TEXT_MODEL: 'custom-embed',
    })
    expect(explicitModel.embedding.hasOpenAiConfig).toBe(true)
    expect(explicitModel.embedding.textModel).toBe('custom-embed')
    expect(explicitModel.embedding.dimensions).toBe(1536)

    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_OPENAI_API_KEY: 'sk-embed' }).embedding,
    ).toMatchObject({ hasOpenAiConfig: true, dimensions: 1536 })
    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_OPENAI_BASE_URL: 'https://embed.example.test/v1' })
        .embedding,
    ).toMatchObject({ hasOpenAiConfig: true, dimensions: 1536 })
  })

  it('defaults to 1536 when AI is unbound and respects explicit EMBEDDING_DIMENSIONS', () => {
    expect(parseServerConfig({}).embedding.dimensions).toBe(1536)
    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_DIMENSIONS: '1024' }).embedding.dimensions,
    ).toBe(1024)
  })
})

function makeEnv(overrides: Partial<LitekeepEnv>): LitekeepEnv {
  return overrides as LitekeepEnv
}

function makeBrowserBinding(): FetcherBinding {
  return { fetch: vi.fn<FetcherBinding['fetch']>() }
}

describe('browser CDP env parsing and client config', () => {
  it('treats empty browser env strings as undefined and defaults BROWSER_HEADERS to {}', () => {
    const config = parseServerConfig({
      BROWSER_WEBSOCKET_URL: '',
      BROWSER_WEB_URL: '',
      BROWSER_API_KEY: '',
      BROWSER_HEADERS: '   ',
    })
    expect(config.crawler.browserWebsocketUrl).toBeUndefined()
    expect(config.crawler.browserWebUrl).toBeUndefined()
    expect(config.crawler.browserApiKey).toBeUndefined()
    expect(config.crawler.browserHeaders).toEqual({})
  })

  it('validates browser URL protocols and keeps browser secrets out of client config', () => {
    const config = parseServerConfig({
      BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com/session',
      BROWSER_WEB_URL: 'https://cdp.example.com',
      BROWSER_API_KEY: 'secret-key',
      BROWSER_HEADERS: '{"X-Tenant":"acme"}',
    })
    expect(config.crawler.browserWebsocketUrl).toBe('wss://connect.browserbase.com/session')
    expect(config.crawler.browserWebUrl).toBe('https://cdp.example.com')
    expect(config.crawler.browserApiKey).toBe('secret-key')
    expect(config.crawler.browserHeaders).toEqual({ 'X-Tenant': 'acme' })

    expect(() => parseServerConfig({ BROWSER_WEBSOCKET_URL: 'ftp://example.com' })).toThrow()
    expect(() => parseServerConfig({ BROWSER_WEB_URL: 'wss://example.com' })).toThrow()

    const client = buildClientConfig(config)
    expect(client.crawler).not.toHaveProperty('browserWebsocketUrl')
    expect(client.crawler).not.toHaveProperty('browserWebUrl')
    expect(client.crawler).not.toHaveProperty('browserApiKey')
    expect(client.crawler).not.toHaveProperty('browserHeaders')
  })

  it.each(['not-json', '[]', 'null', '"str"', '42', '{"X-Num":123}'])(
    'rejects invalid BROWSER_HEADERS value: %s',
    rawHeaders => {
      expect(() => parseServerConfig({ BROWSER_HEADERS: rawHeaders })).toThrow(
        'BROWSER_HEADERS must be a JSON object of string header values',
      )
    },
  )
})

describe('detectCdpProviderName', () => {
  it.each([
    ['wss://browserbase.com', 'Browserbase'],
    ['wss://CONNECT.BROWSERBASE.COM?apiKey=1', 'Browserbase'],
    ['wss://chrome.browserless.io', 'Browserless'],
    ['wss://browserless.io', 'Browserless'],
    ['wss://connect.steel.dev', 'Steel'],
    ['wss://steel.dev', 'Steel'],
    ['ws://lightpanda.io', 'Lightpanda'],
    ['wss://cloud.lightpanda.io', 'Lightpanda'],
    ['wss://euwest.cloud.lightpanda.cloud', 'Lightpanda'],
    ['wss://brd.superproxy.io:9222', 'Bright Data'],
    ['https://brightdata.com', 'Bright Data'],
    ['wss://proxy.brightdata.com', 'Bright Data'],
    ['wss://browser.zenrows.com', 'ZenRows'],
    ['wss://zenrows.com', 'ZenRows'],
    ['wss://browser.scrapeless.com', 'Scrapeless'],
    ['wss://scrapeless.com', 'Scrapeless'],
    ['wss://wss.hyperbrowser.ai', 'Hyperbrowser'],
    ['wss://hyperbrowser.ai', 'Hyperbrowser'],
    ['wss://browser.onkernel.com', 'Kernel'],
    ['wss://onkernel.com', 'Kernel'],
    ['wss://connect.anchorbrowser.io', 'Anchor Browser'],
    ['wss://anchorbrowser.io', 'Anchor Browser'],
    ['https://api.cloudflare.com/client/v4/accounts/id/browser-rendering', 'Cloudflare Browser Rendering'],
    ['wss://lightpanda.cloud', 'CDP (lightpanda.cloud)'],
    ['wss://superproxy.io', 'CDP (superproxy.io)'],
    ['wss://evilbrowserbase.com', 'CDP (evilbrowserbase.com)'],
    ['ws://127.0.0.1:9222/devtools/browser/abc', 'CDP (127.0.0.1:9222)'],
  ])('maps %s to %s', (rawUrl, expected) => {
    expect(detectCdpProviderName(rawUrl)).toBe(expected)
  })
})

describe('prepareCdpFetchTarget', () => {
  it('rewrites ws/wss schemes to http/https and rejects unsupported protocols', () => {
    expect(prepareCdpFetchTarget('ws://127.0.0.1:9222/devtools/browser/1')).toEqual({
      httpUrl: 'http://127.0.0.1:9222/devtools/browser/1',
      headers: {},
    })
    expect(prepareCdpFetchTarget('wss://connect.browserbase.com/session?a=1')).toEqual({
      httpUrl: 'https://connect.browserbase.com/session?a=1',
      headers: {},
    })
    expect(() => prepareCdpFetchTarget('ftp://example.com')).toThrow('Unsupported CDP protocol: ftp:')
  })

  it('extracts UTF-8 URL userinfo into Basic auth and strips credentials from the URL', () => {
    const user = 'brd-customer-demo'
    const password = 'pässword:✓'
    const rawUrl = `wss://${encodeURIComponent(user)}:${encodeURIComponent(password)}@brd.superproxy.io:9222/cdp`
    const expectedToken = Buffer.from(`${user}:${password}`, 'utf8').toString('base64')

    const result = prepareCdpFetchTarget(rawUrl, { apiKey: 'ignored-key' })
    expect(result).toEqual({
      httpUrl: 'https://brd.superproxy.io:9222/cdp',
      headers: { Authorization: `Basic ${expectedToken}` },
    })
  })

  it('adds Bearer auth from apiKey and respects case-insensitive existing Authorization headers', () => {
    const headers = { 'X-Custom': '1' }
    expect(prepareCdpFetchTarget('https://cdp.example.com', { apiKey: 'token-123', headers })).toEqual({
      httpUrl: 'https://cdp.example.com/',
      headers: { 'X-Custom': '1', Authorization: 'Bearer token-123' },
    })
    expect(headers).toEqual({ 'X-Custom': '1' })

    expect(
      prepareCdpFetchTarget('wss://user:pass@brd.superproxy.io:9222', {
        apiKey: 'ignored-key',
        headers: { authorization: 'Custom override' },
      }),
    ).toEqual({
      httpUrl: 'https://brd.superproxy.io:9222/',
      headers: { authorization: 'Custom override' },
    })
  })
})

function mockJsonFetch(body: unknown, status = 200) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }))
}

describe('discoverCdpWebSocketTarget', () => {
  it('fetches /json/version once, rewrites loopback behind reverse proxy, upgrades scheme, and propagates query params', async () => {
    const fetchMock = mockJsonFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/abc?existing=1' })

    const target = await discoverCdpWebSocketTarget('https://proxy.example.com/chrome/?token=secret&existing=2', {
      apiKey: 'api-key',
      headers: { 'X-Trace': 'yes' },
      fetchImpl: fetchMock,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [requestedUrl, init] = fetchMock.mock.calls[0]
    expect(requestedUrl).toBe('https://proxy.example.com/chrome/json/version?token=secret&existing=2')
    expect(init?.method).toBe('GET')
    expect(init?.headers).toEqual({ 'X-Trace': 'yes', Authorization: 'Bearer api-key' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)

    expect(target).toEqual({
      httpUrl: 'https://proxy.example.com/chrome/devtools/browser/abc?existing=1&token=secret',
      headers: { 'X-Trace': 'yes', Authorization: 'Bearer api-key' },
    })
  })

  it('does not duplicate /json/version and supports wsEndpoint, connectUrl, and cdpUrl aliases', async () => {
    for (const [field, endpoint, expectedUrl] of [
      ['wsEndpoint', 'ws://proxy.example.com/ws/1', 'https://proxy.example.com/ws/1'],
      ['connectUrl', 'ws://proxy.example.com/ws/2', 'https://proxy.example.com/ws/2'],
      ['cdpUrl', 'http://proxy.example.com/ws/3', 'https://proxy.example.com/ws/3'],
    ] as const) {
      const fetchMock = mockJsonFetch({ [field]: endpoint })

      const target = await discoverCdpWebSocketTarget('https://proxy.example.com/cdp/json/version/', {
        fetchImpl: fetchMock,
      })

      expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.example.com/cdp/json/version')
      expect(target.httpUrl).toBe(expectedUrl)
    }
  })

  it('rewrites loopback endpoints when ports differ and preserves same-port loopback endpoints', async () => {
    const proxiedFetch = mockJsonFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/chrome-other/ws' })
    const proxied = await discoverCdpWebSocketTarget('http://localhost:8080/chrome', { fetchImpl: proxiedFetch })
    expect(proxied.httpUrl).toBe('http://localhost:8080/chrome/chrome-other/ws')

    const directFetch = mockJsonFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/1' })
    const direct = await discoverCdpWebSocketTarget('http://127.0.0.1:9222', { fetchImpl: directFetch })
    expect(direct.httpUrl).toBe('http://127.0.0.1:9222/devtools/browser/1')
  })

  it('throws clear errors on HTTP failure or missing WebSocket URL', async () => {
    const failedFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('nope', { status: 502 }))
    await expect(discoverCdpWebSocketTarget('https://cdp.example.com', { fetchImpl: failedFetch })).rejects.toThrow(
      'CDP discovery failed (502)',
    )

    const emptyFetch = mockJsonFetch({})
    await expect(discoverCdpWebSocketTarget('https://cdp.example.com', { fetchImpl: emptyFetch })).rejects.toThrow(
      'CDP discovery response missing webSocketDebuggerUrl',
    )
  })
})

describe('resolveBrowserConfig and isBrowserConfigured', () => {
  it('returns null when unconfigured or disabled by CRAWLER_HEADLESS_BROWSER=false', () => {
    expect(resolveBrowserConfig(makeEnv({}))).toBeNull()
    expect(isBrowserConfigured(makeEnv({}))).toBe(false)

    const disabledEnv = makeEnv({
      CRAWLER_HEADLESS_BROWSER: 'false',
      BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com',
      BROWSER_WEB_URL: 'https://cdp.example.com',
      BROWSER: makeBrowserBinding(),
    })
    expect(resolveBrowserConfig(disabledEnv)).toBeNull()
    expect(isBrowserConfigured(disabledEnv)).toBe(false)
  })

  it('applies precedence BROWSER_WEBSOCKET_URL > BROWSER_WEB_URL > env.BROWSER', () => {
    const binding = makeBrowserBinding()

    const wsConfig = resolveBrowserConfig(
      makeEnv({
        BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com',
        BROWSER_WEB_URL: 'https://cdp.example.com',
        BROWSER_API_KEY: 'ws-key',
        BROWSER_HEADERS: '{"X-Mode":"ws"}',
        BROWSER: binding,
      }),
    )
    expect(wsConfig).toEqual({
      kind: 'websocket',
      endpointUrl: 'wss://connect.browserbase.com',
      apiKey: 'ws-key',
      headers: { 'X-Mode': 'ws' },
      providerName: 'Browserbase',
    })
    expect(isBrowserConfigured(makeEnv({ BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com' }))).toBe(true)

    const webConfig = resolveBrowserConfig(
      makeEnv({
        BROWSER_WEBSOCKET_URL: '',
        BROWSER_WEB_URL: 'https://chrome.browserless.io',
        BROWSER_API_KEY: '',
        BROWSER: binding,
      }),
    )
    expect(webConfig).toEqual({
      kind: 'web',
      endpointUrl: 'https://chrome.browserless.io',
      headers: {},
      providerName: 'Browserless',
    })

    const bindingConfig = resolveBrowserConfig(makeEnv({ BROWSER: binding }))
    expect(bindingConfig).toEqual({
      kind: 'cloudflare-binding',
      binding,
      providerName: 'Cloudflare Browser Run',
    })
    expect(isBrowserConfigured(makeEnv({ BROWSER: binding }))).toBe(true)
  })
})
