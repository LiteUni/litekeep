import type { Browser, BrowserContext, ConnectionTransport, Page } from '@cloudflare/puppeteer'
import type { BrowserProviderConfig, LitekeepEnv } from '@liteuni/litekeep-shared/config'
import puppeteer from '@cloudflare/puppeteer'
import {
  discoverCdpWebSocketTarget,
  prepareCdpFetchTarget,
  resolveBrowserConfig,
} from '@liteuni/litekeep-shared/config'

const maxUpgradeErrorBodyChars = 200
const networkIdleQuietMs = 500
const defaultViewport = { width: 1440, height: 900 }
const textDecoder = new TextDecoder()

type RequestDisposition = 'allow' | 'aborted' | 'blockedbyclient'

interface BrowserPageOptions {
  timezoneId?: string
  javaScriptEnabled?: boolean
  offline?: boolean
}

interface BrowserGotoOptions {
  timeoutMs?: number
  waitUntil?: 'load' | 'domcontentloaded'
  waitForNetworkIdleMs?: number
}

interface BrowserScreenshotOptions {
  type?: 'jpeg' | 'png'
  fullPage?: boolean
  quality?: number
  timeoutMs?: number
}

export interface BrowserPage {
  url: () => string
  setViewport: (viewport: { width: number; height: number }) => Promise<void>
  setRequestHandler: (handler: (url: string) => RequestDisposition) => Promise<void>
  goto: (url: string, options?: BrowserGotoOptions) => Promise<{ status: number | null }>
  setContent: (html: string, options?: { timeoutMs?: number }) => Promise<void>
  content: () => Promise<string>
  screenshot: (options?: BrowserScreenshotOptions) => Promise<Uint8Array>
  pdf: (options?: { printBackground?: boolean; timeoutMs?: number }) => Promise<Uint8Array>
}

interface AcquiredBrowser {
  browser: Browser
  externalWs: WebSocket | null
}

function decodeWsMessage(data: unknown): string {
  if (typeof data === 'string') {
    return data
  }
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return textDecoder.decode(data)
  }
  return ''
}

function createWebSocketTransport(ws: WebSocket): ConnectionTransport {
  ws.accept()
  const transport: ConnectionTransport = {
    send(message) {
      ws.send(message)
    },
    close() {
      try {
        ws.close(1000, 'done')
      } catch {
        // Socket may already be closing
      }
    },
  }
  ws.addEventListener('message', event => {
    const raw = decodeWsMessage(event.data)
    if (raw.length > 0) {
      transport.onmessage?.(raw)
    }
  })
  ws.addEventListener('close', () => {
    transport.onclose?.()
  })
  return transport
}

async function extractUpgradeWebSocket(providerName: string, response: Response): Promise<WebSocket> {
  const ws = (response as Response & { webSocket?: WebSocket | null }).webSocket
  if (ws) {
    return ws
  }
  const body = (await response.text().catch(() => '')).trim().slice(0, maxUpgradeErrorBodyChars)
  const detail = body.length > 0 ? `: ${body}` : ''
  throw new Error(`${providerName} WebSocket upgrade failed (${response.status})${detail}`)
}

async function openBrowser(config: BrowserProviderConfig): Promise<AcquiredBrowser> {
  if (config.kind === 'cloudflare-binding') {
    const browser = await puppeteer.launch({ fetch: async (input, init) => config.binding.fetch(input, init) })
    return { browser, externalWs: null }
  }

  const target =
    config.kind === 'web'
      ? await discoverCdpWebSocketTarget(config.endpointUrl, { apiKey: config.apiKey, headers: config.headers })
      : prepareCdpFetchTarget(config.endpointUrl, { apiKey: config.apiKey, headers: config.headers })

  const wsRes = await fetch(target.httpUrl, {
    method: 'GET',
    headers: { ...target.headers, Upgrade: 'websocket' },
  })
  const externalWs = await extractUpgradeWebSocket(config.providerName, wsRes)
  try {
    const browser = await puppeteer.connect({
      transport: createWebSocketTransport(externalWs),
      defaultViewport,
    })
    return { browser, externalWs }
  } catch (error) {
    try {
      externalWs.close(1000, 'connect failed')
    } catch {
      // Socket may already be closing
    }
    throw error
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number | undefined, label: string): Promise<T> {
  if (timeoutMs === undefined) {
    return promise
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

function createBrowserPage(page: Page): BrowserPage {
  let requestHandler: ((url: string) => RequestDisposition) | null = null
  let listenerAttached = false

  return {
    url: () => page.url(),

    async setViewport(viewport) {
      await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 })
    },

    async setRequestHandler(handler) {
      requestHandler = handler
      if (!listenerAttached) {
        listenerAttached = true
        page.on('request', req => {
          if (!requestHandler || req.isInterceptResolutionHandled()) {
            return
          }
          const disposition = requestHandler(req.url())
          if (disposition === 'allow') {
            void req.continue().catch(() => undefined)
          } else {
            void req.abort(disposition).catch(() => undefined)
          }
        })
      }
      await page.setRequestInterception(true)
    },

    async goto(targetUrl, options = {}) {
      const response = await page.goto(targetUrl, {
        timeout: options.timeoutMs,
        waitUntil: options.waitUntil ?? 'domcontentloaded',
      })
      if (options.waitForNetworkIdleMs !== undefined && options.waitForNetworkIdleMs > 0) {
        await page
          .waitForNetworkIdle({ idleTime: networkIdleQuietMs, timeout: options.waitForNetworkIdleMs })
          .catch(() => undefined)
      }
      return { status: response?.status() ?? null }
    },

    async setContent(html, options = {}) {
      await page.setContent(html, { timeout: options.timeoutMs, waitUntil: 'load' })
    },

    async content() {
      try {
        return await page.content()
      } catch (domError) {
        // Partial-DOM engines such as Lightpanda may not implement DOM.getDocument
        const evaluated: unknown = await page
          .evaluate('document.documentElement ? document.documentElement.outerHTML : ""')
          .catch(() => {
            throw domError
          })
        if (typeof evaluated !== 'string') {
          throw domError
        }
        return evaluated
      }
    },

    async screenshot(options = {}) {
      const format = options.type ?? 'jpeg'
      const data = await withTimeout(
        page.screenshot({
          type: format,
          fullPage: options.fullPage,
          ...(format === 'jpeg' && options.quality !== undefined ? { quality: options.quality } : {}),
        }),
        options.timeoutMs,
        'Page screenshot',
      )
      return new Uint8Array(data)
    },

    async pdf(options = {}) {
      const data = await page.pdf({
        width: '8.27in',
        height: '11.69in',
        printBackground: options.printBackground ?? true,
        timeout: options.timeoutMs,
      })
      return new Uint8Array(data)
    },
  }
}

async function acquirePage(browser: Browser): Promise<{
  context: BrowserContext | null
  page: Page
  ownsContext: boolean
  ownsPage: boolean
}> {
  let context: BrowserContext | null = null
  let ownsContext = false
  try {
    context = await browser.createBrowserContext()
    ownsContext = true
  } catch {
    // Providers without multi-context support reuse the default browser context
    context = browser.defaultBrowserContext()
  }

  let page: Page | undefined
  let ownsPage = false
  try {
    page = await context.newPage()
    ownsPage = true
  } catch {
    // Single-tab SaaS sessions disallow creating new targets
    page = (await context.pages()).at(0) ?? (await browser.pages()).at(0)
  }
  if (page === undefined) {
    throw new Error('Browser provider returned no usable page target')
  }
  return { context, page, ownsContext, ownsPage }
}

/** Runs a callback against a Puppeteer page on Browser Run or an external CDP endpoint with guaranteed cleanup */
export async function withBrowserPage<T>(
  env: LitekeepEnv,
  options: BrowserPageOptions,
  fn: (page: BrowserPage) => Promise<T>,
): Promise<T> {
  const config = resolveBrowserConfig(env)
  if (!config) {
    throw new Error('No browser provider is configured')
  }

  const { browser, externalWs } = await openBrowser(config)
  let ownedContext: BrowserContext | null = null
  let ownedPage: Page | null = null
  try {
    const acquired = await acquirePage(browser)
    if (acquired.ownsContext) {
      ownedContext = acquired.context
    }
    if (acquired.ownsPage) {
      ownedPage = acquired.page
    }
    await acquired.page.setViewport({ ...defaultViewport, deviceScaleFactor: 1 })
    if (options.timezoneId !== undefined && options.timezoneId.length > 0) {
      await acquired.page.emulateTimezone(options.timezoneId)
    }
    if (options.javaScriptEnabled === false) {
      await acquired.page.setJavaScriptEnabled(false)
    }
    if (options.offline === true) {
      await acquired.page.setOfflineMode(true)
    }
    return await fn(createBrowserPage(acquired.page))
  } finally {
    if (ownedContext !== null) {
      await ownedContext.close().catch(() => undefined)
    } else if (ownedPage !== null) {
      await ownedPage.close().catch(() => undefined)
    }
    if (config.kind === 'cloudflare-binding') {
      await browser.close().catch(() => undefined)
    } else {
      await browser.disconnect().catch(() => undefined)
      try {
        externalWs?.close(1000, 'done')
      } catch {
        // Socket may already be closing
      }
    }
  }
}
