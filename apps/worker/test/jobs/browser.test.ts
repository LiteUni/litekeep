import type { FetcherBinding } from '@liteuni/litekeep-shared/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withBrowserPage } from '../../src/jobs/crawler/browser'
import { bytesToBase64 } from '../../src/utils/encoding'
import { createTestHarness } from '../support/app-harness'

interface CdpCommand {
  id: number
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

interface MockCdpServerOptions {
  failCreateBrowserContext?: boolean
  failCreateTarget?: boolean
  existingTargets?: { type: string; targetId: string }[]
  failGetTargets?: boolean
  failGetFrameTree?: boolean
  failDomGetDocument?: boolean
  failFetchEnable?: boolean
  runtimeEvaluateValue?: unknown
  responseFrameId?: string
  emitMainAndSubframe?: boolean
  navigateStatus?: number
}

function emitNavigateEvents(server: WebSocket, cmd: CdpCommand, options: MockCdpServerOptions) {
  const targetUrl = String(cmd.params?.url ?? '')
  server.send(
    JSON.stringify({
      method: 'Fetch.requestPaused',
      sessionId: cmd.sessionId,
      params: { requestId: 'req-blocked', request: { url: 'http://127.0.0.1/secret' } },
    }),
  )
  server.send(
    JSON.stringify({
      method: 'Fetch.requestPaused',
      sessionId: cmd.sessionId,
      params: { requestId: 'req-ok', request: { url: targetUrl } },
    }),
  )
  server.send(
    JSON.stringify({
      method: 'Network.responseReceived',
      sessionId: cmd.sessionId,
      params: {
        type: 'Document',
        frameId: options.responseFrameId ?? 'frame-1',
        response: { status: options.navigateStatus ?? 201 },
      },
    }),
  )
  if (options.emitMainAndSubframe) {
    server.send(
      JSON.stringify({
        method: 'Page.frameNavigated',
        sessionId: cmd.sessionId,
        params: { frame: { id: 'root-frame', url: targetUrl } },
      }),
    )
    server.send(
      JSON.stringify({
        method: 'Page.frameNavigated',
        sessionId: cmd.sessionId,
        params: { frame: { id: 'sub-frame', parentId: 'root-frame', url: 'https://sub.example.com' } },
      }),
    )
  } else {
    server.send(
      JSON.stringify({
        method: 'Page.frameNavigated',
        sessionId: cmd.sessionId,
        params: { frame: { id: 'frame-1', url: targetUrl } },
      }),
    )
  }
  server.send(
    JSON.stringify({ id: cmd.id, result: { frameId: 'frame-1', loaderId: 'loader-1' }, sessionId: cmd.sessionId }),
  )
  queueMicrotask(() => {
    server.send(
      JSON.stringify({
        method: 'Page.domContentEventFired',
        sessionId: cmd.sessionId,
        params: { timestamp: 1 },
      }),
    )
  })
}

function createMockCdpServer(options: MockCdpServerOptions = {}) {
  const receivedCommands: CdpCommand[] = []
  const sampleHtml = '<html><body><h1>Native CDP</h1></body></html>'
  const sampleScreenshot = new Uint8Array([1, 2, 3, 4])
  const samplePdf = new Uint8Array([80, 68, 70, 45])

  const pair = new WebSocketPair()
  const client = pair[0]
  const server = pair[1]
  server.accept()

  server.addEventListener('message', event => {
    const cmd = JSON.parse(String(event.data)) as CdpCommand
    receivedCommands.push(cmd)

    const reply = (result: Record<string, unknown> = {}) => {
      server.send(JSON.stringify({ id: cmd.id, result, sessionId: cmd.sessionId }))
    }
    const fail = (message: string) => {
      server.send(JSON.stringify({ id: cmd.id, error: { message }, sessionId: cmd.sessionId }))
    }

    switch (cmd.method) {
      case 'Target.createBrowserContext':
        if (options.failCreateBrowserContext) {
          fail('Browser contexts not supported')
          return
        }
        reply({ browserContextId: 'ctx-1' })
        return
      case 'Target.createTarget':
        if (options.failCreateTarget) {
          fail('Cannot create target')
          return
        }
        reply({ targetId: 'tgt-1' })
        return
      case 'Target.getTargets':
        if (options.failGetTargets) {
          fail('Target.getTargets not supported')
          return
        }
        reply({
          targetInfos: options.existingTargets ?? [
            { type: 'browser', targetId: 'browser-1' },
            { type: 'page', targetId: 'existing-page-1' },
          ],
        })
        return
      case 'Target.attachToTarget':
        reply({ sessionId: 'tgt-sess-1' })
        return
      case 'Fetch.enable':
        if (options.failFetchEnable) {
          fail('Fetch domain unsupported')
          return
        }
        reply({})
        return
      case 'Page.getFrameTree':
        if (options.failGetFrameTree) {
          fail('Page.getFrameTree not supported')
          return
        }
        reply({ frameTree: { frame: { id: 'frame-1', url: 'about:blank' } } })
        return
      case 'Page.navigate':
        emitNavigateEvents(server, cmd, options)
        return
      case 'Page.setDocumentContent':
        reply({})
        queueMicrotask(() => {
          server.send(
            JSON.stringify({
              method: 'Page.loadEventFired',
              sessionId: cmd.sessionId,
              params: { timestamp: 2 },
            }),
          )
        })
        return
      case 'DOM.getDocument':
        if (options.failDomGetDocument) {
          fail('DOM.getDocument not supported')
          return
        }
        reply({ root: { nodeId: 42 } })
        return
      case 'DOM.getOuterHTML':
        reply({ outerHTML: sampleHtml })
        return
      case 'Runtime.evaluate':
        reply({
          result: {
            type: 'string',
            value: 'runtimeEvaluateValue' in options ? options.runtimeEvaluateValue : sampleHtml,
          },
        })
        return
      case 'Page.captureScreenshot':
        reply({ data: bytesToBase64(sampleScreenshot) })
        return
      case 'Page.printToPDF':
        reply({ data: bytesToBase64(samplePdf) })
        return
      default:
        reply({})
    }
  })

  return { client, receivedCommands, sampleHtml, sampleScreenshot, samplePdf }
}

function createMockCdpBrowser(options: MockCdpServerOptions = {}) {
  const mockServer = createMockCdpServer(options)
  const fetchSpy = vi.fn<FetcherBinding['fetch']>(async (input, init) => {
    const url = getRequestUrl(input)
    if (url === 'http://fake.host/v1/devtools/browser' && init?.method === 'POST') {
      return new Response(JSON.stringify({ sessionId: 'sess-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const headers = new Headers(init?.headers)
    if (url === 'http://fake.host/v1/devtools/browser/sess-123' && headers.get('upgrade') === 'websocket') {
      return new Response(null, { status: 101, webSocket: mockServer.client })
    }

    return new Response('Not found', { status: 404 })
  })

  const browser: FetcherBinding = { fetch: fetchSpy }
  return { browser, fetchSpy, ...mockServer }
}

function getRequestUrl(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
}

describe('native Browser Run CDP client', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('multiplexes CDP commands, filters requests, extracts HTML/screenshot/PDF, and cleans up', async () => {
    const mock = createMockCdpBrowser()
    const harness = createTestHarness({ BROWSER: mock.browser })

    const result = await withBrowserPage(
      harness.env,
      { timezoneId: 'UTC', javaScriptEnabled: false, offline: true },
      async page => {
        await page.setViewport({ width: 768, height: 1024 })
        await page.setRequestHandler(url => (url.includes('127.0.0.1') ? 'blockedbyclient' : 'allow'))
        const nav = await page.goto('https://example.com/native', {
          waitUntil: 'domcontentloaded',
          timeoutMs: 5_000,
        })
        const html = await page.content()
        const screenshot = await page.screenshot({ type: 'jpeg', fullPage: true, quality: 80 })
        const pdf = await page.pdf({ printBackground: true })
        await page.setContent('<p>Static</p>', { timeoutMs: 2_000 })
        return { nav, url: page.url(), html, screenshot, pdf }
      },
    )

    expect(result.nav.status).toBe(201)
    expect(result.url).toBe('https://example.com/native')
    expect(result.html).toBe(mock.sampleHtml)
    expect(result.screenshot).toEqual(mock.sampleScreenshot)
    expect(result.pdf).toEqual(mock.samplePdf)

    const methods = mock.receivedCommands.map(cmd => cmd.method)
    expect(methods).toContain('Emulation.setTimezoneOverride')
    expect(methods).toContain('Emulation.setScriptExecutionDisabled')
    expect(methods).toContain('Network.emulateNetworkConditions')
    expect(methods).toContain('Fetch.enable')
    expect(methods).toContain('Fetch.failRequest')
    expect(methods).toContain('Fetch.continueRequest')
    expect(methods).toContain('DOM.getDocument')
    expect(methods).toContain('DOM.getOuterHTML')
    expect(methods).toContain('Target.disposeBrowserContext')
    expect(methods).toContain('Browser.close')

    const failCmd = mock.receivedCommands.find(cmd => cmd.method === 'Fetch.failRequest')
    expect(failCmd?.params).toEqual({ requestId: 'req-blocked', errorReason: 'BlockedByClient' })

    const pdfCmd = mock.receivedCommands.find(cmd => cmd.method === 'Page.printToPDF')
    expect(pdfCmd?.params).toEqual({ paperWidth: 8.27, paperHeight: 11.69, printBackground: true })
  })

  it('disposes browser context and closes browser when callback throws', async () => {
    const mock = createMockCdpBrowser()
    const harness = createTestHarness({ BROWSER: mock.browser })

    await expect(
      withBrowserPage(harness.env, {}, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const methods = mock.receivedCommands.map(cmd => cmd.method)
    expect(methods).toContain('Target.disposeBrowserContext')
    expect(methods).toContain('Browser.close')
  })

  it('throws when no browser provider is configured', async () => {
    const harness = createTestHarness()
    await expect(withBrowserPage(harness.env, {}, async () => 'ok')).rejects.toThrow(
      'No browser provider is configured',
    )
  })

  it('connects to BROWSER_WEBSOCKET_URL over env.BROWSER with Bearer auth and headers without Browser.close', async () => {
    const bindingMock = createMockCdpBrowser()
    const externalServer = createMockCdpServer()
    const fetchCalls: { url: string; headers: Headers }[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      fetchCalls.push({ url: getRequestUrl(input), headers: new Headers(init?.headers) })
      return new Response(null, { status: 101, webSocket: externalServer.client })
    })

    const harness = createTestHarness({
      BROWSER: bindingMock.browser,
      BROWSER_WEBSOCKET_URL: 'wss://chrome.browserless.io?token=query-token',
      BROWSER_API_KEY: 'api-secret',
      BROWSER_HEADERS: JSON.stringify({ 'X-Custom-Header': 'litekeep' }),
    })

    const html = await withBrowserPage(harness.env, {}, async page => {
      await page.goto('https://example.com/ws')
      return page.content()
    })

    expect(html).toBe(externalServer.sampleHtml)
    expect(bindingMock.fetchSpy).not.toHaveBeenCalled()
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe('https://chrome.browserless.io/?token=query-token')
    expect(fetchCalls[0]?.headers.get('upgrade')).toBe('websocket')
    expect(fetchCalls[0]?.headers.get('authorization')).toBe('Bearer api-secret')
    expect(fetchCalls[0]?.headers.get('x-custom-header')).toBe('litekeep')

    const methods = externalServer.receivedCommands.map(cmd => cmd.method)
    expect(methods).toContain('Target.disposeBrowserContext')
    expect(methods).not.toContain('Browser.close')
  })

  it('extracts Bright Data Basic auth from BROWSER_WEBSOCKET_URL userinfo', async () => {
    const externalServer = createMockCdpServer()
    let capturedUrl = ''
    let capturedHeaders = new Headers()

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      capturedUrl = getRequestUrl(input)
      capturedHeaders = new Headers(init?.headers)
      return new Response(null, { status: 101, webSocket: externalServer.client })
    })

    const harness = createTestHarness({
      BROWSER_WEBSOCKET_URL: 'wss://brd-user:brd-pass@brd.superproxy.io:9222',
    })

    await withBrowserPage(harness.env, {}, async page => page.url())

    expect(capturedUrl).toBe('https://brd.superproxy.io:9222/')
    expect(capturedHeaders.get('authorization')).toBe(`Basic ${btoa('brd-user:brd-pass')}`)
    expect(externalServer.receivedCommands.map(cmd => cmd.method)).not.toContain('Browser.close')
  })

  it('discovers WebSocket target via BROWSER_WEB_URL /json/version and upgrades without Browser.close', async () => {
    const externalServer = createMockCdpServer()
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
      return new Response(null, { status: 101, webSocket: externalServer.client })
    })

    const harness = createTestHarness({
      BROWSER_WEB_URL: 'https://cdp.example.com/browser',
      BROWSER_API_KEY: 'web-secret',
    })

    const html = await withBrowserPage(harness.env, {}, async page => page.content())

    expect(html).toBe(externalServer.sampleHtml)
    expect(fetchCalls.map(call => call.url)).toEqual([
      'https://cdp.example.com/browser/json/version',
      'https://cdp.example.com/browser/devtools/browser/abc',
    ])
    expect(fetchCalls[0]?.headers.get('authorization')).toBe('Bearer web-secret')
    expect(fetchCalls[1]?.headers.get('authorization')).toBe('Bearer web-secret')
    expect(fetchCalls[1]?.headers.get('upgrade')).toBe('websocket')
    expect(externalServer.receivedCommands.map(cmd => cmd.method)).not.toContain('Browser.close')
  })

  it('includes provider name, status, and truncated body on failed WebSocket upgrade', async () => {
    const longError = 'x'.repeat(260)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(longError, { status: 403 }))

    const harness = createTestHarness({
      BROWSER_WEBSOCKET_URL: 'wss://chrome.browserless.io?token=bad',
    })

    await expect(withBrowserPage(harness.env, {}, async page => page.url())).rejects.toThrow(
      `Browserless WebSocket upgrade failed (403): ${'x'.repeat(200)}`,
    )
  })

  it('falls back to Target.createTarget and Target.closeTarget when createBrowserContext fails', async () => {
    const externalServer = createMockCdpServer({ failCreateBrowserContext: true })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 101, webSocket: externalServer.client }),
    )

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://connect.browserbase.com' })
    await withBrowserPage(harness.env, {}, async page => page.url())

    const createTargetCmd = externalServer.receivedCommands.find(cmd => cmd.method === 'Target.createTarget')
    expect(createTargetCmd?.params).toEqual({ url: 'about:blank' })

    const methods = externalServer.receivedCommands.map(cmd => cmd.method)
    expect(methods).not.toContain('Target.disposeBrowserContext')
    expect(methods).toContain('Target.closeTarget')
    expect(methods).not.toContain('Browser.close')
  })

  it('falls back to Target.getTargets page target when createTarget fails without closing it', async () => {
    const externalServer = createMockCdpServer({ failCreateBrowserContext: true, failCreateTarget: true })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 101, webSocket: externalServer.client }),
    )

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://connect.steel.dev' })
    await withBrowserPage(harness.env, {}, async page => page.url())

    const attachCmd = externalServer.receivedCommands.find(cmd => cmd.method === 'Target.attachToTarget')
    expect(attachCmd?.params).toEqual({ targetId: 'existing-page-1', flatten: true })

    const methods = externalServer.receivedCommands.map(cmd => cmd.method)
    expect(methods).not.toContain('Target.closeTarget')
    expect(methods).not.toContain('Browser.close')
  })

  it('supports root session, missing Page.getFrameTree, and Runtime.evaluate content fallback', async () => {
    const externalServer = createMockCdpServer({
      failCreateBrowserContext: true,
      failCreateTarget: true,
      failGetTargets: true,
      failGetFrameTree: true,
      failDomGetDocument: true,
      emitMainAndSubframe: true,
      responseFrameId: 'other-frame-id',
      navigateStatus: 202,
      runtimeEvaluateValue: '<html><body>Fallback HTML</body></html>',
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 101, webSocket: externalServer.client }),
    )

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://cloud.lightpanda.io/ws' })
    const result = await withBrowserPage(harness.env, {}, async page => {
      const nav = await page.goto('https://example.com/lightpanda')
      const html = await page.content()
      return { nav, url: page.url(), html }
    })

    expect(result.nav.status).toBe(202)
    expect(result.url).toBe('https://example.com/lightpanda')
    expect(result.html).toBe('<html><body>Fallback HTML</body></html>')
    expect(externalServer.receivedCommands.every(cmd => cmd.sessionId === undefined)).toBe(true)
    expect(externalServer.receivedCommands.map(cmd => cmd.method)).toContain('Runtime.evaluate')
  })

  it('rethrows the original DOM error when Runtime.evaluate fallback returns a non-string', async () => {
    const externalServer = createMockCdpServer({
      failDomGetDocument: true,
      runtimeEvaluateValue: 123,
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 101, webSocket: externalServer.client }),
    )

    const harness = createTestHarness({ BROWSER_WEBSOCKET_URL: 'wss://cloud.lightpanda.io/ws' })
    await expect(withBrowserPage(harness.env, {}, async page => page.content())).rejects.toThrow(
      'DOM.getDocument not supported',
    )
  })

  it('propagates Fetch.enable failures instead of swallowing SSRF interception errors', async () => {
    const mock = createMockCdpBrowser({ failFetchEnable: true })
    const harness = createTestHarness({ BROWSER: mock.browser })

    await expect(
      withBrowserPage(harness.env, {}, async page => {
        await page.setRequestHandler(() => 'allow')
      }),
    ).rejects.toThrow('Fetch domain unsupported')
  })
})
