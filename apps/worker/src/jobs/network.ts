import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import ipaddr from 'ipaddr.js'

const defaultMaxRedirects = 10

const blockedIpRanges = new Set([
  'unspecified',
  'broadcast',
  'multicast',
  'linkLocal',
  'loopback',
  'carrierGradeNat',
  'private',
  'uniqueLocal',
  'reserved',
  'rfc6052',
  '6to4',
  'teredo',
  'benchmarking',
  'amt',
  'discard',
  'orchid',
  'orchid2',
])

export type UrlValidationResult = { ok: true; url: URL } | { ok: false; reason: string }

function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
}

function isAllowedInternalHostname(hostname: string, allowedHostnames: string[] | undefined): boolean {
  if (!allowedHostnames || allowedHostnames.length === 0) {
    return false
  }
  const normalized = normalizeHostname(hostname)
  return allowedHostnames.some(entry => normalizeHostname(entry) === normalized)
}

function isBlockedIpLiteral(hostname: string): string | null {
  if (!ipaddr.isValid(hostname)) {
    return null
  }
  let parsed = ipaddr.parse(hostname)
  if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
    parsed = (parsed as ipaddr.IPv6).toIPv4Address()
  }
  const range = parsed.range()
  if (blockedIpRanges.has(range)) {
    return `Resolved to blocked IP range (${range})`
  }
  return null
}

/** Validates HTTP(S) URLs against SSRF targets without Node DNS sockets */
export function validateUrl(rawUrl: string, env?: LitekeepEnv): UrlValidationResult {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, reason: 'Invalid URL' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `Unsupported protocol "${parsed.protocol}"` }
  }

  const allowedInternalHostnames = getServerConfig(env).allowedInternalHostnames
  const hostname = normalizeHostname(parsed.hostname)
  if (isAllowedInternalHostname(hostname, allowedInternalHostnames)) {
    return { ok: true, url: parsed }
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    return { ok: false, reason: `Blocked internal hostname "${hostname}"` }
  }

  const ipReason = isBlockedIpLiteral(hostname)
  if (ipReason !== null) {
    return { ok: false, reason: ipReason }
  }

  return { ok: true, url: parsed }
}

export interface SafeFetchOptions extends RequestInit {
  env?: LitekeepEnv
  maxRedirects?: number
}

/** Performs Web fetch while validating the target and every redirect hop against SSRF rules */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<Response> {
  const { env, maxRedirects = defaultMaxRedirects, redirect: _ignored, ...init } = options
  let currentUrl = rawUrl

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validation = validateUrl(currentUrl, env)
    if (!validation.ok) {
      throw new Error(`Disallowed URL "${currentUrl}": ${validation.reason}`)
    }

    const response = await fetch(validation.url.toString(), {
      ...init,
      redirect: 'manual',
    })

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null || location.length === 0) {
        return response
      }
      if (hop === maxRedirects) {
        throw new Error(`Too many redirects fetching "${rawUrl}"`)
      }
      await response.body?.cancel().catch(() => undefined)
      currentUrl = new URL(location, validation.url).toString()
      continue
    }

    return response
  }

  throw new Error(`Too many redirects fetching "${rawUrl}"`)
}

/** Reads a Response body into bytes while enforcing a hard byte cap */
export async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null) {
    const parsedLength = Number.parseInt(contentLength, 10)
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Content length exceeds maximum allowed size (${maxBytes} bytes)`)
    }
  }

  if (!response.body) {
    return new Uint8Array(0)
  }

  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    for (;;) {
      const readResult = await reader.read()
      if (readResult.done) {
        break
      }
      const value = readResult.value
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`Content length exceeds maximum allowed size (${maxBytes} bytes)`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const merged = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}
