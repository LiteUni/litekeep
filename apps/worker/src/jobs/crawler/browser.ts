import type { FetcherBinding, LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { base64ToBytes } from '../../utils/encoding'

const cdpBaseUrl = 'http://fake.host/v1/devtools/browser'
const defaultCommandTimeoutMs = 30_000
const networkIdleQuietMs = 500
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

interface CdpMessage {
  id?: number
  method?: string
  params?: Record<string, unknown>
  sessionId?: string
  result?: Record<string, unknown>
  error?: { message?: string }
}

interface PendingCommand {
  resolve: (result: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

type CdpEventListener = (params: Record<string, unknown>, sessionId?: string) => void

interface CdpClient {
  send: (
    method: string,
    params?: Record<string, unknown>,
    options?: { sessionId?: string; timeoutMs?: number },
  ) => Promise<Record<string, unknown>>
  on: (method: string, listener: CdpEventListener) => () => void
  waitForEvent: (
    method: string,
    predicate: (params: Record<string, unknown>, sessionId?: string) => boolean,
    timeoutMs: number,
  ) => { promise: Promise<Record<string, unknown>>; cancel: () => void }
  close: () => void
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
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

function createCdpClient(ws: WebSocket): CdpClient {
  let nextId = 1
  let closed = false
  const pending = new Map<number, PendingCommand>()
  const listeners = new Map<string, Set<CdpEventListener>>()

  const rejectAllPending = (reason: string) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
    }
    pending.clear()
  }

  const handleMessage = (event: MessageEvent) => {
    const raw = decodeWsMessage(event.data)
    if (raw.length === 0) {
      return
    }
    let message: CdpMessage
    try {
      message = JSON.parse(raw) as CdpMessage
    } catch {
      return
    }

    if (typeof message.id === 'number') {
      const entry = pending.get(message.id)
      if (!entry) {
        return
      }
      pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) {
        entry.reject(new Error(message.error.message ?? 'CDP command failed'))
      } else {
        entry.resolve(message.result ?? {})
      }
      return
    }

    if (typeof message.method !== 'string') {
      return
    }
    const methodListeners = listeners.get(message.method)
    if (!methodListeners) {
      return
    }
    for (const listener of [...methodListeners]) {
      listener(message.params ?? {}, message.sessionId)
    }
  }

  ws.addEventListener('message', handleMessage)
  ws.addEventListener('close', () => {
    closed = true
    rejectAllPending('CDP WebSocket closed')
  })
  ws.addEventListener('error', () => {
    closed = true
    rejectAllPending('CDP WebSocket error')
  })
  ws.accept()

  const on = (method: string, listener: CdpEventListener): (() => void) => {
    let set = listeners.get(method)
    if (!set) {
      set = new Set()
      listeners.set(method, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  const send: CdpClient['send'] = async (method, params = {}, options = {}) => {
    if (closed) {
      throw new Error(`CDP connection closed before calling ${method}`)
    }
    const id = nextId++
    const timeoutMs = options.timeoutMs ?? defaultCommandTimeoutMs
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      const payload =
        options.sessionId !== undefined ? { id, method, params, sessionId: options.sessionId } : { id, method, params }
      try {
        ws.send(JSON.stringify(payload))
      } catch (error) {
        pending.delete(id)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  const waitForEvent: CdpClient['waitForEvent'] = (method, predicate, timeoutMs) => {
    let remove = () => {}
    let timer: ReturnType<typeof setTimeout> | undefined
    let settled = false
    const promise = new Promise<Record<string, unknown>>((resolve, reject) => {
      timer = setTimeout(() => {
        if (settled) {
          return
        }
        settled = true
        remove()
        reject(new Error(`Timed out waiting for CDP event ${method} after ${timeoutMs}ms`))
      }, timeoutMs)
      remove = on(method, (params, sessionId) => {
        if (settled || !predicate(params, sessionId)) {
          return
        }
        settled = true
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        remove()
        resolve(params)
      })
    })
    return {
      promise,
      cancel: () => {
        if (settled) {
          return
        }
        settled = true
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        remove()
      },
    }
  }

  const close = () => {
    if (closed) {
      return
    }
    closed = true
    rejectAllPending('CDP client closed')
    listeners.clear()
    try {
      ws.close(1000, 'done')
    } catch {
      // Socket may already be closing
    }
  }

  return { send, on, waitForEvent, close }
}

async function openBrowserSession(browser: FetcherBinding): Promise<WebSocket> {
  const createRes = await browser.fetch(cdpBaseUrl, { method: 'POST' })
  if (!createRes.ok) {
    throw new Error(`Browser Run session creation failed (${createRes.status})`)
  }
  const sessionBody = await createRes.json<{ sessionId?: string }>()
  if (typeof sessionBody.sessionId !== 'string' || sessionBody.sessionId.length === 0) {
    throw new Error('Browser Run session response missing sessionId')
  }

  const wsRes = await browser.fetch(`${cdpBaseUrl}/${encodeURIComponent(sessionBody.sessionId)}`, {
    method: 'GET',
    headers: { Upgrade: 'websocket' },
  })
  const ws = (wsRes as Response & { webSocket?: WebSocket | null }).webSocket
  if (!ws) {
    throw new Error(`Browser Run WebSocket upgrade failed (${wsRes.status})`)
  }
  return ws
}

async function waitForNetworkIdle(
  inFlightRequests: Set<string>,
  subscribeChange: (listener: () => void) => () => void,
  maxWaitMs: number,
): Promise<void> {
  await new Promise<void>(resolve => {
    let quietTimer: ReturnType<typeof setTimeout> | undefined
    let maxTimer: ReturnType<typeof setTimeout> | undefined
    let unsubscribe = () => {}
    const finish = () => {
      if (quietTimer !== undefined) {
        clearTimeout(quietTimer)
      }
      if (maxTimer !== undefined) {
        clearTimeout(maxTimer)
      }
      unsubscribe()
      resolve()
    }
    const scheduleQuietCheck = () => {
      if (quietTimer !== undefined) {
        clearTimeout(quietTimer)
        quietTimer = undefined
      }
      if (inFlightRequests.size === 0) {
        quietTimer = setTimeout(finish, networkIdleQuietMs)
      }
    }
    maxTimer = setTimeout(finish, maxWaitMs)
    unsubscribe = subscribeChange(scheduleQuietCheck)
    scheduleQuietCheck()
  })
}

function createBrowserPage(cdp: CdpClient, sessionId: string, mainFrameId: string, initialUrl: string): BrowserPage {
  let currentUrl = initialUrl
  const inFlightRequests = new Set<string>()
  const networkListeners = new Set<() => void>()
  let requestHandler: ((url: string) => RequestDisposition) | null = null

  const notifyNetworkChange = () => {
    for (const listener of networkListeners) {
      listener()
    }
  }

  cdp.on('Page.frameNavigated', (params, eventSessionId) => {
    if (eventSessionId !== sessionId) {
      return
    }
    const frame = asRecord(params.frame)
    if (frame?.id === mainFrameId && typeof frame.url === 'string') {
      currentUrl = frame.url
    }
  })

  cdp.on('Network.requestWillBeSent', (params, eventSessionId) => {
    if (eventSessionId === sessionId && typeof params.requestId === 'string') {
      inFlightRequests.add(params.requestId)
      notifyNetworkChange()
    }
  })

  const clearRequest = (params: Record<string, unknown>, eventSessionId?: string) => {
    if (eventSessionId === sessionId && typeof params.requestId === 'string') {
      inFlightRequests.delete(params.requestId)
      notifyNetworkChange()
    }
  }
  cdp.on('Network.loadingFinished', clearRequest)
  cdp.on('Network.loadingFailed', clearRequest)

  cdp.on('Fetch.requestPaused', (params, eventSessionId) => {
    if (eventSessionId !== sessionId || !requestHandler || typeof params.requestId !== 'string') {
      return
    }
    const request = asRecord(params.request)
    const reqUrl = typeof request?.url === 'string' ? request.url : ''
    const disposition = requestHandler(reqUrl)
    const command = disposition === 'allow' ? 'Fetch.continueRequest' : 'Fetch.failRequest'
    const commandParams =
      disposition === 'allow'
        ? { requestId: params.requestId }
        : {
            requestId: params.requestId,
            errorReason: disposition === 'aborted' ? 'Aborted' : 'BlockedByClient',
          }
    void cdp.send(command, commandParams, { sessionId }).catch(() => undefined)
  })

  const sendTarget = async (method: string, params?: Record<string, unknown>, timeoutMs?: number) =>
    cdp.send(method, params, { sessionId, timeoutMs })

  return {
    url: () => currentUrl,

    async setViewport(viewport) {
      await sendTarget('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      })
    },

    async setRequestHandler(handler) {
      requestHandler = handler
      await sendTarget('Fetch.enable', {
        patterns: [{ urlPattern: '*', requestStage: 'Request' }],
      })
    },

    async goto(targetUrl, options = {}) {
      const timeoutMs = options.timeoutMs ?? defaultCommandTimeoutMs
      const loadEvent = options.waitUntil === 'load' ? 'Page.loadEventFired' : 'Page.domContentEventFired'
      let mainDocumentStatus: number | null = null
      inFlightRequests.clear()

      const removeResponseListener = cdp.on('Network.responseReceived', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || params.type !== 'Document' || params.frameId !== mainFrameId) {
          return
        }
        const response = asRecord(params.response)
        if (typeof response?.status === 'number') {
          mainDocumentStatus = response.status
        }
      })

      const eventWait = cdp.waitForEvent(
        loadEvent,
        (_params, eventSessionId) => eventSessionId === sessionId,
        timeoutMs,
      )
      try {
        const navResult = await sendTarget('Page.navigate', { url: targetUrl }, timeoutMs)
        if (typeof navResult.errorText === 'string' && navResult.errorText.length > 0) {
          eventWait.cancel()
          throw new Error(`Navigation failed: ${navResult.errorText}`)
        }
        await eventWait.promise
      } finally {
        eventWait.cancel()
        removeResponseListener()
      }

      if (options.waitForNetworkIdleMs !== undefined && options.waitForNetworkIdleMs > 0) {
        await waitForNetworkIdle(
          inFlightRequests,
          listener => {
            networkListeners.add(listener)
            return () => networkListeners.delete(listener)
          },
          options.waitForNetworkIdleMs,
        )
      }

      if (currentUrl === initialUrl && initialUrl === 'about:blank') {
        currentUrl = targetUrl
      }
      return { status: mainDocumentStatus }
    },

    async setContent(html, options = {}) {
      const timeoutMs = options.timeoutMs ?? defaultCommandTimeoutMs
      const eventWait = cdp.waitForEvent(
        'Page.loadEventFired',
        (_params, eventSessionId) => eventSessionId === sessionId,
        timeoutMs,
      )
      try {
        await sendTarget('Page.setDocumentContent', { frameId: mainFrameId, html }, timeoutMs)
        await eventWait.promise.catch(() => undefined)
      } finally {
        eventWait.cancel()
      }
    },

    async content() {
      const doc = await sendTarget('DOM.getDocument', { depth: 0 })
      const root = asRecord(doc.root)
      if (typeof root?.nodeId !== 'number') {
        throw new TypeError('CDP DOM.getDocument returned no root nodeId')
      }
      const result = await sendTarget('DOM.getOuterHTML', { nodeId: root.nodeId })
      return typeof result.outerHTML === 'string' ? result.outerHTML : ''
    },

    async screenshot(options = {}) {
      const format = options.type ?? 'jpeg'
      const result = await sendTarget(
        'Page.captureScreenshot',
        {
          format,
          ...(format === 'jpeg' && options.quality !== undefined ? { quality: options.quality } : {}),
          ...(options.fullPage === true ? { captureBeyondViewport: true } : {}),
        },
        options.timeoutMs,
      )
      if (typeof result.data !== 'string') {
        throw new TypeError('CDP Page.captureScreenshot returned no data')
      }
      return base64ToBytes(result.data)
    },

    async pdf(options = {}) {
      const result = await sendTarget(
        'Page.printToPDF',
        {
          paperWidth: 8.27,
          paperHeight: 11.69,
          printBackground: options.printBackground ?? true,
        },
        options.timeoutMs,
      )
      if (typeof result.data !== 'string') {
        throw new TypeError('CDP Page.printToPDF returned no data')
      }
      return base64ToBytes(result.data)
    },
  }
}

async function setupTargetPage(
  cdp: CdpClient,
  browserContextId: string,
  options: BrowserPageOptions,
): Promise<BrowserPage> {
  const target = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId })
  if (typeof target.targetId !== 'string') {
    throw new TypeError('CDP Target.createTarget returned no targetId')
  }
  const attached = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })
  if (typeof attached.sessionId !== 'string') {
    throw new TypeError('CDP Target.attachToTarget returned no sessionId')
  }
  const sessionId = attached.sessionId

  await Promise.all([
    cdp.send('Page.enable', {}, { sessionId }),
    cdp.send('Network.enable', {}, { sessionId }),
    cdp.send('DOM.enable', {}, { sessionId }),
    cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      { sessionId },
    ),
  ])

  if (options.timezoneId !== undefined && options.timezoneId.length > 0) {
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: options.timezoneId }, { sessionId })
  }
  if (options.javaScriptEnabled === false) {
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: true }, { sessionId })
  }
  if (options.offline === true) {
    await cdp.send(
      'Network.emulateNetworkConditions',
      { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
      { sessionId },
    )
  }

  const tree = await cdp.send('Page.getFrameTree', {}, { sessionId })
  const frameTree = asRecord(tree.frameTree)
  const frame = asRecord(frameTree?.frame)
  const mainFrameId = typeof frame?.id === 'string' ? frame.id : ''
  const initialUrl = typeof frame?.url === 'string' ? frame.url : 'about:blank'
  return createBrowserPage(cdp, sessionId, mainFrameId, initialUrl)
}

/** Launches a Cloudflare Browser Run session over native CDP WebSocket and guarantees cleanup */
export async function withBrowserPage<T>(
  env: LitekeepEnv,
  options: BrowserPageOptions,
  fn: (page: BrowserPage) => Promise<T>,
): Promise<T> {
  if (!env.BROWSER) {
    throw new Error('BROWSER binding is not available')
  }

  const ws = await openBrowserSession(env.BROWSER)
  const cdp = createCdpClient(ws)
  let browserContextId: string | null = null
  try {
    const context = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })
    if (typeof context.browserContextId !== 'string') {
      throw new TypeError('CDP Target.createBrowserContext returned no browserContextId')
    }
    browserContextId = context.browserContextId
    const page = await setupTargetPage(cdp, browserContextId, options)
    return await fn(page)
  } finally {
    if (browserContextId !== null) {
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined)
    }
    await cdp.send('Browser.close', {}).catch(() => undefined)
    cdp.close()
  }
}
