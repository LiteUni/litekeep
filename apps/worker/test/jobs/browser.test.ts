import type { Browser, BrowserContext, HTTPRequest, Page } from '@cloudflare/puppeteer'
import type { FetcherBinding } from '@liteuni/litekeep-shared/config'
import type { MockInstance } from 'vitest'
import puppeteer from '@cloudflare/puppeteer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withBrowserPage } from '../../src/jobs/crawler/browser'
import { createTestHarness } from '../support/app-harness'

interface MockPageControls {
  page: Page
  emitRequest: (url: string) => void
  urlSpy: ReturnType<typeof vi.fn<() => string>>
  setViewportSpy: ReturnType<typeof vi.fn>
  emulateTimezoneSpy: ReturnType<typeof vi.fn>
  setJavaScriptEnabledSpy: ReturnType<typeof vi.fn>
  setOfflineModeSpy: ReturnType<typeof vi.fn>
  setRequestInterceptionSpy: ReturnType<typeof vi.fn>
  gotoSpy: ReturnType<typeof vi.fn>
  waitForNetworkIdleSpy: ReturnType<typeof vi.fn>
  setContentSpy: ReturnType<typeof vi.fn>
  contentSpy: ReturnType<typeof vi.fn>
  evaluateSpy: ReturnType<typeof vi.fn>
  screenshotSpy: ReturnType<typeof vi.fn>
  pdfSpy: ReturnType<typeof vi.fn>
  closeSpy: ReturnType<typeof vi.fn>
  continueSpy: ReturnType<typeof vi.fn>
  abortSpy: ReturnType<typeof vi.fn>
}

interface MockBrowserControls {
  browser: Browser
  context: BrowserContext
  pageControls: MockPageControls
  createBrowserContextSpy: ReturnType<typeof vi.fn>
  defaultBrowserContextSpy: ReturnType<typeof vi.fn>
  newPageSpy: ReturnType<typeof vi.fn>
  contextCloseSpy: ReturnType<typeof vi.fn>
  browserCloseSpy: ReturnType<typeof vi.fn>
  browserDisconnectSpy: ReturnType<typeof vi.fn>
}

let launchSpy: MockInstance<typeof puppeteer.launch>
let connectSpy: MockInstance<typeof puppeteer.connect>

function createMockBrowser(options?: {
  failCreateBrowserContext?: boolean
  failNewPage?: boolean
  failSetRequestInterception?: boolean
  contentError?: Error
  evaluateResult?: unknown
  navigateStatus?: number | null
  html?: string
  screenshot?: Uint8Array
  pdf?: Uint8Array
}): MockBrowserControls {
  const listeners = new Map<string, Array<(req: HTTPRequest) => void>>()
  const continueSpy = vi.fn(async () => undefined)
  const abortSpy = vi.fn(async () => undefined)
  const urlSpy = vi.fn(() => 'https://example.com/page')
  const setViewportSpy = vi.fn(async () => undefined)
  const emulateTimezoneSpy = vi.fn(async () => undefined)
  const setJavaScriptEnabledSpy = vi.fn(async () => undefined)
  const setOfflineModeSpy = vi.fn(async () => undefined)
  const setRequestInterceptionSpy = vi.fn(async () => {
    if (options?.failSetRequestInterception) {
      throw new Error('Fetch domain unsupported')
    }
  })
  const gotoSpy = vi.fn(async () =>
    options?.navigateStatus === null ? null : { status: () => options?.navigateStatus ?? 201 },
  )
  const waitForNetworkIdleSpy = vi.fn(async () => undefined)
  const setContentSpy = vi.fn(async () => undefined)
  const contentSpy = vi.fn(async () => {
    if (options?.contentError) {
      throw options.contentError
    }
    return options?.html ?? '<html><body><h1>Puppeteer</h1></body></html>'
  })
  const evaluateSpy = vi.fn(async () => options?.evaluateResult ?? '<html><body>Fallback HTML</body></html>')
  const screenshotSpy = vi.fn(async () => options?.screenshot ?? new Uint8Array([1, 2, 3, 4]))
  const pdfSpy = vi.fn(async () => options?.pdf ?? new Uint8Array([80, 68, 70, 45]))
  const closeSpy = vi.fn(async () => undefined)

  const page: Page = {
    url: urlSpy,
    setViewport: setViewportSpy,
    emulateTimezone: emulateTimezoneSpy,
    setJavaScriptEnabled: setJavaScriptEnabledSpy,
    setOfflineMode: setOfflineModeSpy,
    setRequestInterception: setRequestInterceptionSpy,
    on: vi.fn((event: string, listener: (req: HTTPRequest) => void) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    }),
    goto: gotoSpy,
    waitForNetworkIdle: waitForNetworkIdleSpy,
    setContent: setContentSpy,
    content: contentSpy,
    evaluate: evaluateSpy,
    screenshot: screenshotSpy,
    pdf: pdfSpy,
    close: closeSpy,
  } as never

  const emitRequest = (url: string) => {
    const req: HTTPRequest = {
      url: () => url,
      isInterceptResolutionHandled: () => false,
      continue: continueSpy,
      abort: abortSpy,
    } as never
    for (const listener of listeners.get('request') ?? []) {
      listener(req)
    }
  }

  const newPageSpy = vi.fn(async () => {
    if (options?.failNewPage) {
      throw new Error('Cannot create target')
    }
    return page
  })
  const contextCloseSpy = vi.fn(async () => undefined)
  const context: BrowserContext = {
    newPage: newPageSpy,
    pages: vi.fn(async () => [page]),
    close: contextCloseSpy,
  } as never

  const createBrowserContextSpy = vi.fn(async () => {
    if (options?.failCreateBrowserContext) {
      throw new Error('Browser contexts not supported')
    }
    return context
  })
  const defaultBrowserContextSpy = vi.fn(() => context)
  const browserCloseSpy = vi.fn(async () => undefined)
  const browserDisconnectSpy = vi.fn(async () => undefined)
  const browser: Browser = {
    createBrowserContext: createBrowserContextSpy,
    defaultBrowserContext: defaultBrowserContextSpy,
    pages: vi.fn(async () => [page]),
    close: browserCloseSpy,
    disconnect: browserDisconnectSpy,
  } as never

  return {
    browser,
    context,
    pageControls: {
      page,
      emitRequest,
      urlSpy,
      setViewportSpy,
      emulateTimezoneSpy,
      setJavaScriptEnabledSpy,
      setOfflineModeSpy,
      setRequestInterceptionSpy,
      gotoSpy,
      waitForNetworkIdleSpy,
      setContentSpy,
      contentSpy,
      evaluateSpy,
      screenshotSpy,
      pdfSpy,
      closeSpy,
      continueSpy,
      abortSpy,
    },
    createBrowserContextSpy,
    defaultBrowserContextSpy,
    newPageSpy,
    contextCloseSpy,
    browserCloseSpy,
    browserDisconnectSpy,
  }
}

function getRequestUrl(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
}

describe('withBrowserPage with @cloudflare/puppeteer', () => {
  beforeEach(() => {
    launchSpy = vi.spyOn(puppeteer, 'launch')
    connectSpy = vi.spyOn(puppeteer, 'connect')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('launches env.BROWSER, configures page options, intercepts requests, captures outputs, and closes', async () => {
    const mock = createMockBrowser()
    launchSpy.mockResolvedValue(mock.browser)
    const binding: FetcherBinding = { fetch: vi.fn() }
    const harness = createTestHarness({ BROWSER: binding })

    const result = await withBrowserPage(
      harness.env,
      { timezoneId: 'UTC', javaScriptEnabled: false, offline: true },
      async page => {
        await page.setViewport({ width: 768, height: 1024 })
        await page.setRequestHandler(url => (url.includes('127.0.0.1') ? 'blockedbyclient' : 'allow'))
        mock.pageControls.emitRequest('http://127.0.0.1/secret')
        mock.pageControls.emitRequest('https://example.com/ok')
        const nav = await page.goto('https://example.com/page', {
          waitUntil: 'domcontentloaded',
          timeoutMs: 5_000,
          waitForNetworkIdleMs: 1_500,
        })
        const html = await page.content()
        const screenshot = await page.screenshot({ type: 'jpeg', fullPage: true, quality: 80, timeoutMs: 2_000 })
        const pdf = await page.pdf({ printBackground: true, timeoutMs: 3_000 })
        await page.setContent('<p>Static</p>', { timeoutMs: 2_000 })
        return { nav, url: page.url(), html, screenshot, pdf }
      },
    )

    expect(launchSpy).toHaveBeenCalledOnce()
    expect(result.nav.status).toBe(201)
    expect(result.url).toBe('https://example.com/page')
    expect(result.html).toBe('<html><body><h1>Puppeteer</h1></body></html>')
    expect(result.screenshot).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(result.pdf).toEqual(new Uint8Array([80, 68, 70, 45]))

    expect(mock.pageControls.emulateTimezoneSpy).toHaveBeenCalledWith('UTC')
    expect(mock.pageControls.setJavaScriptEnabledSpy).toHaveBeenCalledWith(false)
    expect(mock.pageControls.setOfflineModeSpy).toHaveBeenCalledWith(true)
    expect(mock.pageControls.setViewportSpy).toHaveBeenNthCalledWith(1, {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
    })
    expect(mock.pageControls.setViewportSpy).toHaveBeenNthCalledWith(2, {
      width: 768,
      height: 1024,
      deviceScaleFactor: 1,
    })
    expect(mock.pageControls.abortSpy).toHaveBeenCalledWith('blockedbyclient')
    expect(mock.pageControls.continueSpy).toHaveBeenCalledOnce()
    expect(mock.pageControls.waitForNetworkIdleSpy).toHaveBeenCalledWith({ idleTime: 500, timeout: 1_500 })
    expect(mock.pageControls.screenshotSpy).toHaveBeenCalledWith({ type: 'jpeg', fullPage: true, quality: 80 })
    expect(mock.pageControls.pdfSpy).toHaveBeenCalledWith({
      width: '8.27in',
      height: '11.69in',
      printBackground: true,
      timeout: 3_000,
    })
    expect(mock.contextCloseSpy).toHaveBeenCalledOnce()
    expect(mock.browserCloseSpy).toHaveBeenCalledOnce()
    expect(mock.browserDisconnectSpy).not.toHaveBeenCalled()
  })

  it('closes owned context and browser when callback throws', async () => {
    const mock = createMockBrowser()
    launchSpy.mockResolvedValue(mock.browser)
    const harness = createTestHarness({ BROWSER: { fetch: vi.fn() } })

    await expect(
      withBrowserPage(harness.env, {}, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    expect(mock.contextCloseSpy).toHaveBeenCalledOnce()
    expect(mock.browserCloseSpy).toHaveBeenCalledOnce()
  })

  it('throws when no browser provider is configured', async () => {
    const harness = createTestHarness()
    await expect(withBrowserPage(harness.env, {}, async () => 'ok')).rejects.toThrow(
      'No browser provider is configured',
    )
  })

  it('connects to BROWSER_WEBSOCKET_URL over env.BROWSER via WebSocket transport and disconnects instead of closing', async () => {
    const mock = createMockBrowser()
    const pair = new WebSocketPair()
    const clientWs = pair[0]
    const serverWs = pair[1]
    serverWs.accept()
    const serverReceived: string[] = []
    serverWs.addEventListener('message', event => serverReceived.push(String(event.data)))

    const transportReceived: string[] = []
    connectSpy.mockImplementation(async endpoint => {
      if ('transport' in endpoint && endpoint.transport) {
        endpoint.transport.onmessage = msg => transportReceived.push(msg)
        endpoint.transport.send('{"id":1,"method":"Browser.getVersion"}')
        serverWs.send('{"id":1,"result":{}}')
      }
      return mock.browser
    })

    const fetchCalls: { url: string; headers: Headers }[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      fetchCalls.push({ url: getRequestUrl(input), headers: new Headers(init?.headers) })
      return new Response(null, { status: 101, webSocket: clientWs })
    })

    const bindingFetch = vi.fn()
    const harness = createTestHarness({
      BROWSER: { fetch: bindingFetch },
      BROWSER_WEBSOCKET_URL: 'wss://chrome.browserless.io?token=query-token',
      BROWSER_API_KEY: 'api-secret',
      BROWSER_HEADERS: JSON.stringify({ 'X-Custom-Header': 'litekeep' }),
    })

    const html = await withBrowserPage(harness.env, {}, async page => page.content())

    expect(html).toBe('<html><body><h1>Puppeteer</h1></body></html>')
    expect(bindingFetch).not.toHaveBeenCalled()
    expect(launchSpy).not.toHaveBeenCalled()
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe('https://chrome.browserless.io/?token=query-token')
    expect(fetchCalls[0]?.headers.get('upgrade')).toBe('websocket')
    expect(fetchCalls[0]?.headers.get('authorization')).toBe('Bearer api-secret')
    expect(fetchCalls[0]?.headers.get('x-custom-header')).toBe('litekeep')
    await vi.waitFor(() => expect(serverReceived).toEqual(['{"id":1,"method":"Browser.getVersion"}']))
    await vi.waitFor(() => expect(transportReceived).toEqual(['{"id":1,"result":{}}']))
    expect(mock.contextCloseSpy).toHaveBeenCalledOnce()
    expect(mock.browserDisconnectSpy).toHaveBeenCalledOnce()
    expect(mock.browserCloseSpy).not.toHaveBeenCalled()
  })

  it('extracts Basic auth from BROWSER_WEBSOCKET_URL userinfo', async () => {
    const mock = createMockBrowser()
    const pair = new WebSocketPair()
    connectSpy.mockResolvedValue(mock.browser)
    let capturedUrl = ''
    let capturedHeaders = new Headers()

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      capturedUrl = getRequestUrl(input)
      capturedHeaders = new Headers(init?.headers)
      return new Response(null, { status: 101, webSocket: pair[0] })
    })

    const harness = createTestHarness({
      BROWSER_WEBSOCKET_URL: 'wss://brd-user:brd-pass@brd.superproxy.io:9222',
    })

    await withBrowserPage(harness.env, {}, async page => page.url())

    expect(capturedUrl).toBe('https://brd.superproxy.io:9222/')
    expect(capturedHeaders.get('authorization')).toBe(`Basic ${btoa('brd-user:brd-pass')}`)
    expect(mock.browserDisconnectSpy).toHaveBeenCalledOnce()
    expect(mock.browserCloseSpy).not.toHaveBeenCalled()
  })

  it('discovers WebSocket target via BROWSER_WEB_URL /json/version', async () => {
    const mock = createMockBrowser()
    const pair = new WebSocketPair()
    connectSpy.mockResolvedValue(mock.browser)
    const fetchCalls: { url: string; headers: Headers }[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = getRequestUrl(input)
      fetchCalls.push({ url, headers: new Headers(init?.headers) })
      if (url === 'https://cdp.example.com/browser/json/version') {
        return new Response(JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/abc' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(null, { status: 101, webSocket: pair[0] })
    })

    const harness = createTestHarness({
      BROWSER_WEB_URL: 'https://cdp.example.com/browser',
      BROWSER_API_KEY: 'web-secret',
    })

    const html = await withBrowserPage(harness.env, {}, async page => page.content())

    expect(html).toBe('<html><body><h1>Puppeteer</h1></body></html>')
    expect(fetchCalls.map(call => call.url)).toEqual([
      'https://cdp.example.com/browser/json/version',
      'https://cdp.example.com/browser/devtools/browser/abc',
    ])
    expect(fetchCalls[0]?.headers.get('authorization')).toBe('Bearer web-secret')
    expect(fetchCalls[1]?.headers.get('authorization')).toBe('Bearer web-secret')
    expect(fetchCalls[1]?.headers.get('upgrade')).toBe('websocket')
    expect(mock.browserDisconnectSpy).toHaveBeenCalledOnce()
  })

  it('includes provider name, status, and truncated body on failed WebSocket upgrade', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x'.repeat(260), { status: 403 }))
    const harness = createTestHarness({
      BROWSER_WEBSOCKET_URL: 'wss://chrome.browserless.io?token=bad',
    })

    await expect(withBrowserPage(harness.env, {}, async page => page.url())).rejects.toThrow(
      `Browserless WebSocket upgrade failed (403): ${'x'.repeat(200)}`,
    )
  })

  it('falls back to default context and closes owned page when createBrowserContext fails', async () => {
    const mock = createMockBrowser({ failCreateBrowserContext: true })
    const pair = new WebSocketPair()
    connectSpy.mockResolvedValue(mock.browser)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 101, webSocket: pair[0] }))

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com' })
    await withBrowserPage(harness.env, {}, async page => page.url())

    expect(mock.defaultBrowserContextSpy).toHaveBeenCalledOnce()
    expect(mock.contextCloseSpy).not.toHaveBeenCalled()
    expect(mock.pageControls.closeSpy).toHaveBeenCalledOnce()
    expect(mock.browserDisconnectSpy).toHaveBeenCalledOnce()
  })

  it('falls back to existing page without closing it when newPage fails', async () => {
    const mock = createMockBrowser({ failCreateBrowserContext: true, failNewPage: true })
    const pair = new WebSocketPair()
    connectSpy.mockResolvedValue(mock.browser)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 101, webSocket: pair[0] }))

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://connect.steel.dev' })
    await withBrowserPage(harness.env, {}, async page => page.url())

    expect(mock.contextCloseSpy).not.toHaveBeenCalled()
    expect(mock.pageControls.closeSpy).not.toHaveBeenCalled()
    expect(mock.browserDisconnectSpy).toHaveBeenCalledOnce()
  })

  it('falls back to page.evaluate when page.content fails and rethrows original error for non-string results', async () => {
    const fallbackMock = createMockBrowser({
      contentError: new Error('DOM.getDocument not supported'),
      evaluateResult: '<html><body>Fallback HTML</body></html>',
    })
    launchSpy.mockResolvedValueOnce(fallbackMock.browser)
    const harness = createTestHarness({ BROWSER: { fetch: vi.fn() } })

    expect(await withBrowserPage(harness.env, {}, async page => page.content())).toBe(
      '<html><body>Fallback HTML</body></html>',
    )

    const badEvalMock = createMockBrowser({
      contentError: new Error('DOM.getDocument not supported'),
      evaluateResult: 123,
    })
    launchSpy.mockResolvedValueOnce(badEvalMock.browser)

    await expect(withBrowserPage(harness.env, {}, async page => page.content())).rejects.toThrow(
      'DOM.getDocument not supported',
    )
  })

  it('propagates setRequestInterception failures instead of swallowing SSRF interception errors', async () => {
    const mock = createMockBrowser({ failSetRequestInterception: true })
    launchSpy.mockResolvedValue(mock.browser)
    const harness = createTestHarness({ BROWSER: { fetch: vi.fn() } })

    await expect(
      withBrowserPage(harness.env, {}, async page => {
        await page.setRequestHandler(() => 'allow')
      }),
    ).rejects.toThrow('Fetch domain unsupported')
  })
})
