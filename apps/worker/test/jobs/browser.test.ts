import type { FetcherBinding } from '@liteuni/litekeep-shared/config'
import { describe, expect, it } from 'vitest'
import { withBrowserPage } from '../../src/jobs/crawler/browser'
import { bytesToBase64 } from '../../src/utils/encoding'
import { createTestHarness } from '../support/app-harness'

interface CdpCommand {
  id: number
  method: string
  params?: Record<string, unknown>
  sessionId?: string
}

function createMockCdpBrowser() {
  const receivedCommands: CdpCommand[] = []
  const sampleHtml = '<html><body><h1>Native CDP</h1></body></html>'
  const sampleScreenshot = new Uint8Array([1, 2, 3, 4])
  const samplePdf = new Uint8Array([80, 68, 70, 45])

  const browser: FetcherBinding = {
    async fetch(input, init) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'http://fake.host/v1/devtools/browser' && init?.method === 'POST') {
        return new Response(JSON.stringify({ sessionId: 'sess-123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }

      const headers = new Headers(init?.headers)
      if (url === 'http://fake.host/v1/devtools/browser/sess-123' && headers.get('upgrade') === 'websocket') {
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

          switch (cmd.method) {
            case 'Target.createBrowserContext':
              reply({ browserContextId: 'ctx-1' })
              return
            case 'Target.createTarget':
              reply({ targetId: 'tgt-1' })
              return
            case 'Target.attachToTarget':
              reply({ sessionId: 'tgt-sess-1' })
              return
            case 'Page.getFrameTree':
              reply({ frameTree: { frame: { id: 'frame-1', url: 'about:blank' } } })
              return
            case 'Page.navigate': {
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
                  params: { type: 'Document', frameId: 'frame-1', response: { status: 201 } },
                }),
              )
              server.send(
                JSON.stringify({
                  method: 'Page.frameNavigated',
                  sessionId: cmd.sessionId,
                  params: { frame: { id: 'frame-1', url: targetUrl } },
                }),
              )
              reply({ frameId: 'frame-1', loaderId: 'loader-1' })
              queueMicrotask(() => {
                server.send(
                  JSON.stringify({
                    method: 'Page.domContentEventFired',
                    sessionId: cmd.sessionId,
                    params: { timestamp: 1 },
                  }),
                )
              })
              return
            }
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
              reply({ root: { nodeId: 42 } })
              return
            case 'DOM.getOuterHTML':
              reply({ outerHTML: sampleHtml })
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

        return new Response(null, { status: 101, webSocket: client })
      }

      return new Response('Not found', { status: 404 })
    },
  }

  return { browser, receivedCommands, sampleHtml, sampleScreenshot, samplePdf }
}

describe('native Browser Run CDP client', () => {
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
})
