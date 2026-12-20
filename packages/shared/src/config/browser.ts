import type { FetcherBinding, LitekeepEnv } from './env'
import { z } from 'zod'

export type BrowserProviderConfig =
  | {
      kind: 'websocket'
      endpointUrl: string
      apiKey?: string
      headers: Record<string, string>
      providerName: string
    }
  | {
      kind: 'web'
      endpointUrl: string
      apiKey?: string
      headers: Record<string, string>
      providerName: string
    }
  | {
      kind: 'cloudflare-binding'
      binding: FetcherBinding
      providerName: 'Cloudflare Browser Run'
    }

export interface CdpFetchTarget {
  httpUrl: string
  headers: Record<string, string>
}

const websocketBrowserProtocols = new Set(['ws:', 'wss:', 'http:', 'https:'])
const webBrowserProtocols = new Set(['http:', 'https:'])
const browserHeadersError = 'BROWSER_HEADERS must be a JSON object of string header values'
const defaultDiscoveryTimeoutMs = 10_000
const discoveryPathSuffix = '/json/version'
const discoveryUrlFields = ['webSocketDebuggerUrl', 'wsEndpoint', 'connectUrl', 'cdpUrl'] as const
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '0.0.0.0', '::1', '[::1]'])

const exactCdpProviders: Readonly<Record<string, string>> = {
  'api.cloudflare.com': 'Cloudflare Browser Rendering',
}

const cdpDomainProviders: readonly { domain: string; name: string; includeApex: boolean }[] = [
  { domain: 'browserbase.com', name: 'Browserbase', includeApex: true },
  { domain: 'browserless.io', name: 'Browserless', includeApex: true },
  { domain: 'steel.dev', name: 'Steel', includeApex: true },
  { domain: 'lightpanda.io', name: 'Lightpanda', includeApex: true },
  { domain: 'lightpanda.cloud', name: 'Lightpanda', includeApex: false },
  { domain: 'superproxy.io', name: 'Bright Data', includeApex: false },
  { domain: 'brightdata.com', name: 'Bright Data', includeApex: true },
  { domain: 'zenrows.com', name: 'ZenRows', includeApex: true },
  { domain: 'scrapeless.com', name: 'Scrapeless', includeApex: true },
  { domain: 'hyperbrowser.ai', name: 'Hyperbrowser', includeApex: true },
  { domain: 'onkernel.com', name: 'Kernel', includeApex: true },
  { domain: 'anchorbrowser.io', name: 'Anchor Browser', includeApex: true },
]

function optionalBrowserUrl(allowedProtocols: ReadonlySet<string>, errorMessage: string) {
  return z.preprocess(
    value => (value === '' ? undefined : value),
    z
      .string()
      .refine(value => {
        try {
          return allowedProtocols.has(new URL(value).protocol)
        } catch {
          return false
        }
      }, errorMessage)
      .optional(),
  )
}

function parseBrowserHeaders(raw: string): Record<string, string> | null {
  if (raw.trim() === '') {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') {
      return null
    }
    headers[key] = value
  }
  return headers
}

const browserHeadersSchema = z
  .string()
  .prefault('')
  .transform((raw, ctx): Record<string, string> => {
    const parsed = parseBrowserHeaders(raw)
    if (parsed === null) {
      ctx.addIssue({
        code: 'custom',
        message: browserHeadersError,
      })
      return z.NEVER
    }
    return parsed
  })

export const browserEnvShape = {
  CRAWLER_HEADLESS_BROWSER: z
    .string()
    .prefault('true')
    .refine(s => s === 'true' || s === 'false')
    .transform(s => s === 'true'),
  BROWSER_WEBSOCKET_URL: optionalBrowserUrl(
    websocketBrowserProtocols,
    'BROWSER_WEBSOCKET_URL must use ws:, wss:, http:, or https:',
  ),
  BROWSER_WEB_URL: optionalBrowserUrl(webBrowserProtocols, 'BROWSER_WEB_URL must use http: or https:'),
  BROWSER_API_KEY: z.preprocess(value => (value === '' ? undefined : value), z.string().optional()),
  BROWSER_HEADERS: browserHeadersSchema,
}

const browserEnvSchema = z.object(browserEnvShape)

function encodeUtf8Base64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function hasAuthorizationHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some(key => key.toLowerCase() === 'authorization')
}

function isLoopbackHost(hostname: string): boolean {
  return loopbackHosts.has(hostname.toLowerCase())
}

function extractDiscoveredWebSocketUrl(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return undefined
  }
  const record = body as Record<string, unknown>
  for (const field of discoveryUrlFields) {
    const value = record[field]
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim()
    }
  }
  return undefined
}

export function detectCdpProviderName(rawUrl: string): string {
  const parsed = new URL(rawUrl)
  const hostname = parsed.hostname.toLowerCase()
  const exactMatch = exactCdpProviders[hostname]
  if (exactMatch !== undefined) {
    return exactMatch
  }
  for (const provider of cdpDomainProviders) {
    if ((provider.includeApex && hostname === provider.domain) || hostname.endsWith(`.${provider.domain}`)) {
      return provider.name
    }
  }
  return `CDP (${parsed.host})`
}

export function prepareCdpFetchTarget(
  rawUrl: string,
  options?: { apiKey?: string; headers?: Record<string, string> },
): CdpFetchTarget {
  const parsed = new URL(rawUrl)
  // Workers fetch rejects ws/wss schemes and URL userinfo
  if (parsed.protocol === 'ws:') {
    parsed.protocol = 'http:'
  } else if (parsed.protocol === 'wss:') {
    parsed.protocol = 'https:'
  } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported CDP protocol: ${parsed.protocol}`)
  }

  const headers: Record<string, string> = { ...options?.headers }
  const hasAuth = hasAuthorizationHeader(headers)
  if (parsed.username !== '' || parsed.password !== '') {
    if (!hasAuth) {
      const credentials = `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`
      headers.Authorization = `Basic ${encodeUtf8Base64(credentials)}`
    }
    parsed.username = ''
    parsed.password = ''
  } else if (!hasAuth && options?.apiKey !== undefined && options.apiKey !== '') {
    headers.Authorization = `Bearer ${options.apiKey}`
  }

  return { httpUrl: parsed.toString(), headers }
}

export async function discoverCdpWebSocketTarget(
  rawWebUrl: string,
  options?: {
    apiKey?: string
    headers?: Record<string, string>
    timeoutMs?: number
    fetchImpl?: typeof fetch
  },
): Promise<CdpFetchTarget> {
  const baseTarget = prepareCdpFetchTarget(rawWebUrl, options)
  const originUrl = new URL(baseTarget.httpUrl)
  const discoveryUrl = new URL(baseTarget.httpUrl)
  const trimmedPath = discoveryUrl.pathname.replace(/\/+$/, '')
  const hasDiscoverySuffix = trimmedPath.endsWith(discoveryPathSuffix)
  const basePrefix = hasDiscoverySuffix ? trimmedPath.slice(0, -discoveryPathSuffix.length) : trimmedPath
  discoveryUrl.pathname = hasDiscoverySuffix ? trimmedPath : `${trimmedPath}${discoveryPathSuffix}`

  const fetchImpl = options?.fetchImpl ?? fetch
  const res = await fetchImpl(discoveryUrl.toString(), {
    method: 'GET',
    headers: baseTarget.headers,
    signal: AbortSignal.timeout(options?.timeoutMs ?? defaultDiscoveryTimeoutMs),
  })
  if (!res.ok) {
    throw new Error(`CDP discovery failed (${res.status})`)
  }

  const discoveredUrl = extractDiscoveredWebSocketUrl((await res.json()) as unknown)
  if (discoveredUrl === undefined) {
    throw new Error('CDP discovery response missing webSocketDebuggerUrl')
  }

  const wsUrl = new URL(discoveredUrl, baseTarget.httpUrl)
  // Chrome behind a reverse proxy often advertises its internal loopback address
  if (isLoopbackHost(wsUrl.hostname) && (!isLoopbackHost(originUrl.hostname) || wsUrl.port !== originUrl.port)) {
    wsUrl.protocol = originUrl.protocol
    wsUrl.hostname = originUrl.hostname
    wsUrl.port = originUrl.port
    if (basePrefix !== '' && wsUrl.pathname !== basePrefix && !wsUrl.pathname.startsWith(`${basePrefix}/`)) {
      wsUrl.pathname = `${basePrefix}${wsUrl.pathname}`
    }
  }
  if (
    originUrl.protocol === 'https:' &&
    wsUrl.hostname === originUrl.hostname &&
    (wsUrl.protocol === 'ws:' || wsUrl.protocol === 'http:')
  ) {
    wsUrl.protocol = 'https:'
  }

  const existingParamKeys = new Set(wsUrl.searchParams.keys())
  for (const [key, value] of originUrl.searchParams) {
    if (!existingParamKeys.has(key)) {
      wsUrl.searchParams.append(key, value)
    }
  }

  return prepareCdpFetchTarget(wsUrl.toString(), { headers: baseTarget.headers })
}

export function resolveBrowserConfig(env: LitekeepEnv): BrowserProviderConfig | null {
  const parsed = browserEnvSchema.parse(env)
  if (!parsed.CRAWLER_HEADLESS_BROWSER) {
    return null
  }
  const auth = {
    ...(parsed.BROWSER_API_KEY !== undefined ? { apiKey: parsed.BROWSER_API_KEY } : {}),
    headers: parsed.BROWSER_HEADERS,
  }
  // wrangler.jsonc binds env.BROWSER by default, so explicit external URLs take precedence
  if (parsed.BROWSER_WEBSOCKET_URL !== undefined) {
    return {
      kind: 'websocket',
      endpointUrl: parsed.BROWSER_WEBSOCKET_URL,
      ...auth,
      providerName: detectCdpProviderName(parsed.BROWSER_WEBSOCKET_URL),
    }
  }
  if (parsed.BROWSER_WEB_URL !== undefined) {
    return {
      kind: 'web',
      endpointUrl: parsed.BROWSER_WEB_URL,
      ...auth,
      providerName: detectCdpProviderName(parsed.BROWSER_WEB_URL),
    }
  }
  if (env.BROWSER !== undefined) {
    return {
      kind: 'cloudflare-binding',
      binding: env.BROWSER,
      providerName: 'Cloudflare Browser Run',
    }
  }
  return null
}

export function isBrowserConfigured(env: LitekeepEnv): boolean {
  return resolveBrowserConfig(env) !== null
}
