import type {
  D1DatabaseBinding,
  FetcherBinding,
  ImagesBinding,
  LitekeepEnv,
  QueueBinding,
  R2BucketBinding,
  RateLimiterBinding,
  VectorizeIndexBinding,
} from './env'
import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import {
  buildClientConfig,
  detectCdpProviderName,
  discoverCdpWebSocketTarget,
  isBrowserConfigured,
  isDatabaseConfigured,
  isImagesConfigured,
  isLibsqlConfigured,
  isQueueConfigured,
  isRateLimiterConfigured,
  isStorageConfigured,
  isVectorStoreConfigured,
  parseServerConfig,
  prepareCdpFetchTarget,
  resolveBrowserConfig,
  resolveDatabaseConfig,
  resolveImagesConfig,
  resolveLibsqlEndpoint,
  resolveQueueConfig,
  resolveRateLimiterConfig,
  resolveStorageConfig,
  resolveVectorStoreConfig,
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
  return overrides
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

function makeProviderBindings(): {
  db: D1DatabaseBinding
  bucket: R2BucketBinding
  queue: QueueBinding
  vectorize: VectorizeIndexBinding
  images: ImagesBinding
  rateLimiter: RateLimiterBinding
} {
  return {
    db: {
      prepare: vi.fn<D1DatabaseBinding['prepare']>(),
      batch: async () => [],
      exec: vi.fn<D1DatabaseBinding['exec']>(),
      dump: vi.fn<D1DatabaseBinding['dump']>(),
    },
    bucket: {
      head: vi.fn<R2BucketBinding['head']>(),
      get: vi.fn<R2BucketBinding['get']>(),
      put: vi.fn<R2BucketBinding['put']>(),
      delete: vi.fn<R2BucketBinding['delete']>(),
      list: vi.fn<R2BucketBinding['list']>(),
    },
    queue: {
      send: vi.fn<QueueBinding['send']>(),
      sendBatch: vi.fn<QueueBinding['sendBatch']>(),
    },
    vectorize: {
      upsert: vi.fn<VectorizeIndexBinding['upsert']>(),
      query: vi.fn<VectorizeIndexBinding['query']>(),
      deleteByIds: vi.fn<VectorizeIndexBinding['deleteByIds']>(),
      describe: vi.fn<VectorizeIndexBinding['describe']>(),
    },
    images: {
      input: vi.fn<ImagesBinding['input']>(),
    },
    rateLimiter: {
      limit: vi.fn<RateLimiterBinding['limit']>(),
    },
  }
}

describe('provider env normalization and validation', () => {
  it('treats empty and whitespace provider env strings as unset', () => {
    expect(() =>
      parseServerConfig({
        LIBSQL_URL: '',
        LIBSQL_AUTH_TOKEN: '   ',
        S3_ENDPOINT: '',
        S3_BUCKET: '   ',
        S3_REGION: '',
        S3_ACCESS_KEY_ID: '',
        S3_SECRET_ACCESS_KEY: '',
        S3_SESSION_TOKEN: '',
        S3_FORCE_PATH_STYLE: '',
        QUEUE_HTTP_URL: '',
        QUEUE_AUTH_TOKEN: '',
        QUEUE_WEBHOOK_SECRET: '',
        QUEUE_HEADERS: '   ',
        VECTOR_STORE_URL: '',
        VECTOR_STORE_API_KEY: '',
        VECTOR_STORE_COLLECTION: '',
        IMAGES_HTTP_URL: '',
        IMAGES_AUTH_TOKEN: '',
        REDIS_REST_URL: '',
        REDIS_REST_TOKEN: '',
      }),
    ).not.toThrow()

    const emptyEnv = makeEnv({
      LIBSQL_URL: '',
      S3_ENDPOINT: '',
      S3_BUCKET: '',
      S3_ACCESS_KEY_ID: '',
      S3_SECRET_ACCESS_KEY: '',
      QUEUE_HTTP_URL: '',
      QUEUE_HEADERS: '',
      VECTOR_STORE_URL: '',
      IMAGES_HTTP_URL: '',
      REDIS_REST_URL: '',
    })
    expect(resolveDatabaseConfig(emptyEnv)).toBeNull()
    expect(resolveStorageConfig(emptyEnv)).toBeNull()
    expect(resolveQueueConfig(emptyEnv)).toBeNull()
    expect(resolveVectorStoreConfig(emptyEnv)).toBeNull()
    expect(resolveImagesConfig(emptyEnv)).toBeNull()
    expect(resolveRateLimiterConfig(emptyEnv)).toBeNull()
  })

  it.each([
    'LIBSQL_URL',
    'S3_ENDPOINT',
    'QUEUE_HTTP_URL',
    'VECTOR_STORE_URL',
    'IMAGES_HTTP_URL',
    'REDIS_REST_URL',
  ] as const)('rejects non-http(s) URL for %s', envName => {
    expect(() => parseServerConfig({ [envName]: 'ftp://example.com' })).toThrow()
    expect(() => parseServerConfig({ [envName]: 'not-a-url' })).toThrow()
  })

  it.each(['not-json', '[]', 'null', '"str"', '42', '{"X-Num":123}'])(
    'rejects invalid QUEUE_HEADERS value: %s',
    rawHeaders => {
      expect(() => parseServerConfig({ QUEUE_HEADERS: rawHeaders })).toThrow(
        'QUEUE_HEADERS must be a JSON object of string header values',
      )
    },
  )

  it('rejects invalid S3_FORCE_PATH_STYLE values', () => {
    expect(() => parseServerConfig({ S3_FORCE_PATH_STYLE: 'yes' })).toThrow(
      "S3_FORCE_PATH_STYLE must be 'true' or 'false'",
    )
  })
})

describe('resolveLibsqlEndpoint', () => {
  it.each([
    ['libsql://my-db.turso.io', undefined, { url: 'https://my-db.turso.io' }],
    ['libsql://my-db.turso.io/', undefined, { url: 'https://my-db.turso.io' }],
    ['wss://my-db.turso.io///', undefined, { url: 'https://my-db.turso.io' }],
    ['ws://127.0.0.1:8080', undefined, { url: 'http://127.0.0.1:8080' }],
    ['http://127.0.0.1:8080/db', undefined, { url: 'http://127.0.0.1:8080/db/' }],
    ['https://proxy.example.com/libsql/', undefined, { url: 'https://proxy.example.com/libsql/' }],
    ['https://proxy.example.com/libsql?foo=1', undefined, { url: 'https://proxy.example.com/libsql/?foo=1' }],
    ['libsql://127.0.0.1:8080/sub?tls=0', undefined, { url: 'http://127.0.0.1:8080/sub/' }],
    ['libsql://127.0.0.1:8080?tls=false', undefined, { url: 'http://127.0.0.1:8080' }],
    ['libsql://my-db.turso.io?TLS=true', undefined, { url: 'https://my-db.turso.io' }],
    ['libsql://my-db.turso.io?tls=1', undefined, { url: 'https://my-db.turso.io' }],
    ['https://my-db.turso.io?tls=0', undefined, { url: 'https://my-db.turso.io/?tls=0' }],
    [
      'libsql://my-db.turso.io?authToken=url-token&keep=yes',
      undefined,
      { url: 'https://my-db.turso.io/?keep=yes', authToken: 'url-token' },
    ],
    ['libsql://my-db.turso.io?JWT=jwt-token', '   ', { url: 'https://my-db.turso.io', authToken: 'jwt-token' }],
    [
      'libsql://my-db.turso.io/prefix?authToken=url-token&jwt=second',
      '  env-token  ',
      { url: 'https://my-db.turso.io/prefix/', authToken: 'env-token' },
    ],
  ])('normalizes %s', (rawUrl, authToken, expected) => {
    expect(resolveLibsqlEndpoint(rawUrl, authToken)).toEqual(expected)
  })

  it('rejects unsupported schemes, URL credentials, and invalid tls values', () => {
    expect(() => resolveLibsqlEndpoint('postgres://db.example.com')).toThrow(
      'Unsupported LIBSQL_URL protocol: postgres:',
    )
    expect(() => resolveLibsqlEndpoint('libsql://user:pass@my-db.turso.io')).toThrow(
      'LIBSQL_URL must not include credentials; pass LIBSQL_AUTH_TOKEN instead',
    )
    expect(() => resolveLibsqlEndpoint('libsql://my-db.turso.io?tls=maybe')).toThrow(
      'Invalid LIBSQL_URL tls parameter: maybe',
    )
  })
})

describe('provider config resolvers and binding precedence', () => {
  it('resolves database, storage, queue, vector store, images, and rate limiter with external env precedence', () => {
    const bindings = makeProviderBindings()

    expect(
      resolveDatabaseConfig(makeEnv({ LIBSQL_URL: 'libsql://db.turso.io', LIBSQL_AUTH_TOKEN: 'tok', DB: bindings.db })),
    ).toEqual({
      kind: 'libsql',
      url: 'https://db.turso.io',
      authToken: 'tok',
      providerName: 'Turso / libSQL',
    })
    expect(isLibsqlConfigured(makeEnv({ LIBSQL_URL: 'libsql://db.turso.io', DB: bindings.db }))).toBe(true)
    expect(isLibsqlConfigured(makeEnv({ DB: bindings.db }))).toBe(false)
    expect(resolveDatabaseConfig(makeEnv({ DB: bindings.db }))).toEqual({
      kind: 'cloudflare-d1',
      binding: bindings.db,
      providerName: 'Cloudflare D1',
    })
    expect(isDatabaseConfigured(makeEnv({ DB: bindings.db }))).toBe(true)
    expect(isDatabaseConfigured(makeEnv({}))).toBe(false)

    expect(
      resolveStorageConfig(
        makeEnv({
          S3_ENDPOINT: 'https://s3.example.com///',
          S3_BUCKET: 'assets',
          S3_ACCESS_KEY_ID: 'ak',
          S3_SECRET_ACCESS_KEY: 'sk',
          ASSETS_BUCKET: bindings.bucket,
        }),
      ),
    ).toEqual({
      kind: 's3',
      endpoint: 'https://s3.example.com',
      bucket: 'assets',
      region: 'auto',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      forcePathStyle: true,
      providerName: 'S3',
    })
    expect(
      resolveStorageConfig(
        makeEnv({
          S3_ENDPOINT: 'https://s3.example.com',
          S3_BUCKET: 'assets',
          S3_REGION: 'us-east-1',
          S3_ACCESS_KEY_ID: 'ak',
          S3_SECRET_ACCESS_KEY: 'sk',
          S3_SESSION_TOKEN: 'st',
          S3_FORCE_PATH_STYLE: 'false',
        }),
      ),
    ).toEqual({
      kind: 's3',
      endpoint: 'https://s3.example.com',
      bucket: 'assets',
      region: 'us-east-1',
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      sessionToken: 'st',
      forcePathStyle: false,
      providerName: 'S3',
    })
    expect(resolveStorageConfig(makeEnv({ ASSETS_BUCKET: bindings.bucket }))).toEqual({
      kind: 'cloudflare-r2',
      binding: bindings.bucket,
      providerName: 'Cloudflare R2',
    })
    expect(isStorageConfigured(makeEnv({ ASSETS_BUCKET: bindings.bucket }))).toBe(true)
    expect(isStorageConfigured(makeEnv({}))).toBe(false)

    expect(
      resolveQueueConfig(
        makeEnv({
          QUEUE_HTTP_URL: 'https://queue.example.com/publish',
          QUEUE_AUTH_TOKEN: 'q-tok',
          QUEUE_WEBHOOK_SECRET: 'q-secret',
          QUEUE_HEADERS: '{"X-Region":"eu"}',
          QUEUE: bindings.queue,
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://queue.example.com/publish',
      authToken: 'q-tok',
      webhookSecret: 'q-secret',
      headers: { 'X-Region': 'eu' },
      providerName: 'HTTP Queue',
    })
    expect(
      resolveQueueConfig(
        makeEnv({
          QUEUE_HTTP_URL: 'https://queue.example.com/publish',
          QUEUE_HEADERS: '   ',
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://queue.example.com/publish',
      headers: {},
      providerName: 'HTTP Queue',
    })
    expect(resolveQueueConfig(makeEnv({ QUEUE: bindings.queue }))).toEqual({
      kind: 'cloudflare-queues',
      binding: bindings.queue,
      providerName: 'Cloudflare Queues',
    })
    expect(isQueueConfigured(makeEnv({ QUEUE: bindings.queue }))).toBe(true)
    expect(isQueueConfigured(makeEnv({}))).toBe(false)

    expect(
      resolveVectorStoreConfig(
        makeEnv({
          VECTOR_STORE_URL: 'https://qdrant.example.com/',
          VECTOR_STORE_API_KEY: 'vec-key',
          VECTOR_STORE_COLLECTION: '',
          VECTORIZE: bindings.vectorize,
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://qdrant.example.com',
      apiKey: 'vec-key',
      collection: 'litekeep',
      providerName: 'Qdrant',
    })
    expect(resolveVectorStoreConfig(makeEnv({ VECTORIZE: bindings.vectorize }))).toEqual({
      kind: 'cloudflare-vectorize',
      binding: bindings.vectorize,
      providerName: 'Cloudflare Vectorize',
    })
    expect(isVectorStoreConfigured(makeEnv({ VECTORIZE: bindings.vectorize }))).toBe(true)
    expect(isVectorStoreConfigured(makeEnv({}))).toBe(false)

    expect(
      resolveImagesConfig(
        makeEnv({
          IMAGES_HTTP_URL: 'https://images.example.com/transform',
          IMAGES_AUTH_TOKEN: 'img-tok',
          IMAGES: bindings.images,
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://images.example.com/transform',
      authToken: 'img-tok',
      providerName: 'HTTP Images',
    })
    expect(resolveImagesConfig(makeEnv({ IMAGES: bindings.images }))).toEqual({
      kind: 'cloudflare-images',
      binding: bindings.images,
      providerName: 'Cloudflare Images',
    })
    expect(isImagesConfigured(makeEnv({ IMAGES: bindings.images }))).toBe(true)
    expect(isImagesConfigured(makeEnv({}))).toBe(false)

    expect(
      resolveRateLimiterConfig(
        makeEnv({
          REDIS_REST_URL: 'https://redis.example.com/',
          REDIS_REST_TOKEN: 'redis-tok',
          RATE_LIMITER: bindings.rateLimiter,
        }),
      ),
    ).toEqual({
      kind: 'redis-rest',
      endpointUrl: 'https://redis.example.com',
      token: 'redis-tok',
      providerName: 'Redis REST',
    })
    expect(resolveRateLimiterConfig(makeEnv({ RATE_LIMITER: bindings.rateLimiter }))).toEqual({
      kind: 'cloudflare-rate-limiter',
      binding: bindings.rateLimiter,
      providerName: 'Cloudflare Rate Limiting',
    })
    expect(isRateLimiterConfigured(makeEnv({ RATE_LIMITER: bindings.rateLimiter }))).toBe(true)
    expect(isRateLimiterConfigured(makeEnv({}))).toBe(false)
  })

  it('rejects partial S3 config instead of falling back to ASSETS_BUCKET', () => {
    const { bucket } = makeProviderBindings()
    expect(
      resolveDatabaseConfig(makeEnv({ LIBSQL_URL: 'libsql://db.turso.io', REDIS_REST_URL: 'ftp://invalid' })),
    ).toEqual({
      kind: 'libsql',
      url: 'https://db.turso.io',
      providerName: 'Turso / libSQL',
    })
    expect(() =>
      resolveStorageConfig(
        makeEnv({
          S3_ENDPOINT: 'https://s3.example.com',
          S3_BUCKET: '',
          ASSETS_BUCKET: bucket,
        }),
      ),
    ).toThrow('Incomplete S3 storage configuration; missing: S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY')
  })

  it('resolves Turso, Upstash Redis, Vercel KV, QStash, and custom binding provider names', () => {
    const bindings = makeProviderBindings()

    expect(
      resolveDatabaseConfig(
        makeEnv({
          TURSO_DATABASE_URL: 'libsql://app.turso.io',
          TURSO_AUTH_TOKEN: 'turso-tok',
          DB: bindings.db,
        }),
      ),
    ).toEqual({
      kind: 'libsql',
      url: 'https://app.turso.io',
      authToken: 'turso-tok',
      providerName: 'Turso / libSQL',
    })
    expect(
      resolveDatabaseConfig(
        makeEnv({
          LIBSQL_URL: 'libsql://primary.turso.io',
          TURSO_DATABASE_URL: 'libsql://secondary.turso.io',
          TURSO_AUTH_TOKEN: 'shared-tok',
        }),
      ),
    ).toEqual({
      kind: 'libsql',
      url: 'https://primary.turso.io',
      authToken: 'shared-tok',
      providerName: 'Turso / libSQL',
    })

    expect(
      resolveRateLimiterConfig(
        makeEnv({
          UPSTASH_REDIS_REST_URL: 'https://upstash.example.com/',
          UPSTASH_REDIS_REST_TOKEN: 'up-tok',
          KV_REST_API_URL: 'https://kv.example.com/',
          KV_REST_API_TOKEN: 'kv-tok',
        }),
      ),
    ).toEqual({
      kind: 'redis-rest',
      endpointUrl: 'https://upstash.example.com',
      token: 'up-tok',
      providerName: 'Upstash Redis',
    })
    expect(
      resolveRateLimiterConfig(
        makeEnv({
          KV_REST_API_URL: 'https://kv.example.com/',
          KV_REST_API_TOKEN: 'kv-tok',
          RATE_LIMITER: bindings.rateLimiter,
        }),
      ),
    ).toEqual({
      kind: 'redis-rest',
      endpointUrl: 'https://kv.example.com',
      token: 'kv-tok',
      providerName: 'Vercel KV',
    })

    expect(
      resolveQueueConfig(
        makeEnv({
          QSTASH_TOKEN: 'qt-secret',
          PUBLIC_URL: 'https://app.example.com/',
          QUEUE_HEADERS: '{"X-Env":"prod"}',
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://qstash.upstash.io/v2/publish/https://app.example.com/api/internal/queue',
      authToken: 'qt-secret',
      webhookSecret: 'qt-secret',
      headers: { 'X-Env': 'prod' },
      providerName: 'Upstash QStash',
    })
    expect(
      resolveQueueConfig(
        makeEnv({
          QSTASH_URL: 'https://qstash-us-east-1.upstash.io/',
          QSTASH_TOKEN: 'qt-secret',
          QUEUE_WEBHOOK_SECRET: 'custom-hook-secret',
          API_URL: 'https://api.example.com/',
          PUBLIC_URL: 'https://app.example.com/',
        }),
      ),
    ).toEqual({
      kind: 'http',
      endpointUrl: 'https://qstash-us-east-1.upstash.io/v2/publish/https://api.example.com/api/internal/queue',
      authToken: 'qt-secret',
      webhookSecret: 'custom-hook-secret',
      headers: {},
      providerName: 'Upstash QStash',
    })
    expect(
      resolveQueueConfig(
        makeEnv({
          QSTASH_TOKEN: 'qt-secret',
          QUEUE: bindings.queue,
        }),
      ),
    ).toEqual({
      kind: 'cloudflare-queues',
      binding: bindings.queue,
      providerName: 'Cloudflare Queues',
    })

    const blobBinding = { ...bindings.bucket, providerName: 'Vercel Blob' }
    expect(resolveStorageConfig(makeEnv({ ASSETS_BUCKET: blobBinding }))).toEqual({
      kind: 'cloudflare-r2',
      binding: blobBinding,
      providerName: 'Vercel Blob',
    })
    const queueBinding = { ...bindings.queue, providerName: 'Vercel Queues' }
    expect(resolveQueueConfig(makeEnv({ QUEUE: queueBinding }))).toEqual({
      kind: 'cloudflare-queues',
      binding: queueBinding,
      providerName: 'Vercel Queues',
    })
  })
})

describe('parseServerConfig serverVersion', () => {
  it('defaults serverVersion to the package version when SERVER_VERSION is unset or empty', () => {
    expect(parseServerConfig({}).serverVersion).toBe('0.1.0')
    expect(parseServerConfig({ SERVER_VERSION: '' }).serverVersion).toBe('0.1.0')
    expect(parseServerConfig({ SERVER_VERSION: '1.2.3' }).serverVersion).toBe('1.2.3')
  })
})
