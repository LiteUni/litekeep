import type { Context, Env, MiddlewareHandler } from 'hono'

const textEncoder = new TextEncoder()

export function formatEtag(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('W/"') || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed
  }
  return `"${trimmed.replaceAll('"', '')}"`
}

function stripWeakPrefix(etag: string): string {
  return etag.startsWith('W/') ? etag.slice(2) : etag
}

export function matchesIfNoneMatch(ifNoneMatch: string | undefined, etag: string): boolean {
  if (ifNoneMatch === undefined || ifNoneMatch.trim().length === 0) {
    return false
  }
  const normalizedTarget = stripWeakPrefix(formatEtag(etag))
  for (const candidate of ifNoneMatch.split(',')) {
    const trimmed = candidate.trim()
    if (trimmed === '*') {
      return true
    }
    if (trimmed.length > 0 && stripWeakPrefix(trimmed) === normalizedTarget) {
      return true
    }
  }
  return false
}

async function sha256Etag(body: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const input = typeof body === 'string' ? textEncoder.encode(body) : body
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input)
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return `"${hex.slice(0, 32)}"`
}

export function getEdgeCache(): Cache | null {
  if (typeof caches === 'undefined') {
    return null
  }
  return (caches as CacheStorage & { default?: Cache }).default ?? null
}

export function stripTokenQueryParam(rawUrl: string): string {
  const url = new URL(rawUrl)
  url.searchParams.delete('token')
  return url.toString()
}

interface HttpCacheOptions {
  contentType: string
  cacheControl: string
  etag?: string
  edgeCacheKey?: string
}

export async function respondWithHttpCache(
  c: Pick<Context, 'req'>,
  body: string | Uint8Array<ArrayBuffer>,
  options: HttpCacheOptions,
): Promise<Response> {
  const etag = options.etag !== undefined ? formatEtag(options.etag) : await sha256Etag(body)
  const headers = new Headers()
  headers.set('Content-Type', options.contentType)
  headers.set('Cache-Control', options.cacheControl)
  headers.set('ETag', etag)

  if (matchesIfNoneMatch(c.req.header('If-None-Match'), etag)) {
    return new Response(null, { status: 304, headers })
  }

  const response = new Response(body, { status: 200, headers })
  if (options.edgeCacheKey !== undefined && c.req.method === 'GET') {
    const edgeCache = getEdgeCache()
    if (edgeCache !== null) {
      await edgeCache.put(new Request(options.edgeCacheKey), response.clone()).catch(() => undefined)
    }
  }
  return response
}

/** Adds ETag/Cache-Control and converts matching GET 200 responses to 304 without altering OpenAPI route types */
export function conditionalEtagMiddleware<E extends Env = Env>(options?: {
  cacheControl?: string
}): MiddlewareHandler<E> {
  return async (c, next) => {
    await next()
    if (c.req.method !== 'GET' || c.res.status !== 200) {
      return
    }
    const existingEtag = c.res.headers.get('ETag')
    const etag = existingEtag !== null ? formatEtag(existingEtag) : await sha256Etag(await c.res.clone().text())
    const headers = new Headers(c.res.headers)
    headers.set('ETag', etag)
    if (options?.cacheControl !== undefined) {
      headers.set('Cache-Control', options.cacheControl)
    }
    if (matchesIfNoneMatch(c.req.header('If-None-Match'), etag)) {
      c.res = new Response(null, { status: 304, headers })
      return
    }
    c.res = new Response(c.res.body, { status: c.res.status, headers })
  }
}
