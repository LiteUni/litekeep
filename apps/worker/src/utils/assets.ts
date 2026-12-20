import type { assets } from '@liteuni/litekeep-db/schema'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  createAssetReadStream,
  humanFriendlyNameForAssertType,
  mapDBAssetTypeToUserType,
  readAssetMetadata,
} from '@liteuni/litekeep-core'
import { getAlignedExpiry } from '@liteuni/litekeep-shared/signed-tokens'
import { getExtension } from 'hono/utils/mime'
import { formatEtag, getEdgeCache, matchesIfNoneMatch, stripTokenQueryParam } from './http-cache'

type AssetRecord = Pick<typeof assets.$inferSelect, 'id' | 'userId' | 'assetType' | 'contentType' | 'fileName'>

const privateAssetCacheControl = 'private, max-age=31536000, immutable'
const publicAssetCacheControl = 'public, max-age=3600, s-maxage=86400, immutable'
const urlIntervalSeconds = 3600
const urlGraceSeconds = 900
const assetCsp = [
  'sandbox',
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  'img-src https: data: blob:',
  "style-src 'unsafe-inline' https: data:",
  'font-src https: data:',
  "connect-src 'none'",
  'media-src https: data: blob:',
  "object-src 'none'",
  "frame-src 'none'",
].join('; ')

function attachmentDisposition(asset: AssetRecord) {
  let fileName = asset.fileName
  if (fileName === null || fileName.length === 0) {
    fileName = humanFriendlyNameForAssertType(mapDBAssetTypeToUserType(asset.assetType))
    const extension = asset.contentType !== null ? getExtension(asset.contentType) : undefined
    if (extension !== undefined) {
      fileName += `.${extension}`
    }
  }
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`)
  return `attachment; filename*=UTF-8''${encoded}`
}

export function getDefaultAssetExpiry(tokenExpiresAt?: number): number {
  const alignedExpiry = getAlignedExpiry(urlIntervalSeconds, urlGraceSeconds)
  return Math.min(alignedExpiry, tokenExpiresAt ?? alignedExpiry)
}

function parseByteRange(rangeHeader: string, size: number): { start: number; end: number } | 'unsatisfiable' {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (match[1] === '' && match[2] === '')) {
    return 'unsatisfiable'
  }
  if (size === 0) {
    return 'unsatisfiable'
  }
  if (match[1] === '') {
    const suffixLength = Number.parseInt(match[2], 10)
    if (suffixLength <= 0) {
      return 'unsatisfiable'
    }
    const start = Math.max(0, size - suffixLength)
    return { start, end: size - 1 }
  }
  const start = Number.parseInt(match[1], 10)
  const rawEnd = match[2] !== '' ? Number.parseInt(match[2], 10) : size - 1
  const end = Math.min(rawEnd, size - 1)
  if (start >= size || start > end) {
    return 'unsatisfiable'
  }
  return { start, end }
}

interface AssetServeContext {
  env: LitekeepEnv
  req: {
    url?: string
    method?: string
    header: (name: string) => string | undefined
    query: (name: string) => string | undefined
  }
}

interface ServeAssetOptions {
  cacheVisibility?: 'private' | 'public'
}

function buildAssetHeaders(
  asset: AssetRecord,
  contentType: string,
  etag: string,
  cacheControl: string,
  download: boolean,
): Headers {
  const headers = new Headers()
  headers.set('Content-Type', contentType)
  if (download) {
    headers.set('Content-Disposition', attachmentDisposition(asset))
  }
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', cacheControl)
  headers.set('ETag', etag)
  headers.set('Content-Security-Policy', assetCsp)
  headers.set('Accept-Ranges', 'bytes')
  return headers
}

async function matchCachedPublicAsset(
  edgeCache: Cache,
  cacheKey: string,
  ifNoneMatch: string | undefined,
): Promise<Response | null> {
  const cached = await edgeCache.match(new Request(cacheKey))
  if (!cached) {
    return null
  }
  const cachedEtag = cached.headers.get('ETag')
  if (cachedEtag !== null && matchesIfNoneMatch(ifNoneMatch, cachedEtag)) {
    return new Response(null, { status: 304, headers: cached.headers })
  }
  return cached
}

async function serveAssetRange(
  env: LitekeepEnv,
  userId: string,
  assetId: string,
  rangeHeader: string,
  size: number,
  headers: Headers,
): Promise<Response> {
  const parsed = parseByteRange(rangeHeader, size)
  if (parsed === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  const length = parsed.end - parsed.start + 1
  const result = await createAssetReadStream({
    env,
    userId,
    assetId,
    range: { offset: parsed.start, length },
  })
  headers.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${size}`)
  headers.set('Content-Length', String(length))
  return new Response(result.body, { status: 206, headers })
}

function resolvePublicEdgeCache(
  c: AssetServeContext,
  isPublicCacheable: boolean,
): { edgeCache: Cache; edgeCacheKey: string } | null {
  if (!isPublicCacheable || c.req.url === undefined || c.req.method !== 'GET') {
    return null
  }
  const edgeCache = getEdgeCache()
  return edgeCache !== null ? { edgeCache, edgeCacheKey: stripTokenQueryParam(c.req.url) } : null
}

/** Streams an asset directly from R2 with ETag/304, optional edge cache, HTTP Range (206), and sandbox CSP */
export async function serveAsset(c: AssetServeContext, asset: AssetRecord, options: ServeAssetOptions = {}) {
  const { id: assetId, userId } = asset
  const download = c.req.query('download') === '1' || c.req.query('download') === 'true'
  const rangeHeader = c.req.header('Range')
  const hasRange = rangeHeader !== undefined && rangeHeader.length > 0
  const isPublicCacheable = options.cacheVisibility === 'public' && !download && !hasRange
  const ifNoneMatch = c.req.header('If-None-Match')
  const publicCache = resolvePublicEdgeCache(c, isPublicCacheable)

  if (publicCache !== null) {
    const cachedResponse = await matchCachedPublicAsset(publicCache.edgeCache, publicCache.edgeCacheKey, ifNoneMatch)
    if (cachedResponse !== null) {
      return cachedResponse
    }
  }

  const metadata = await readAssetMetadata({ env: c.env, userId, assetId })
  const etag = formatEtag(metadata.etag.length > 0 ? metadata.etag : `${assetId}-${metadata.size}`)
  const cacheControl = isPublicCacheable ? publicAssetCacheControl : privateAssetCacheControl
  const headers = buildAssetHeaders(asset, metadata.contentType, etag, cacheControl, download)

  if (!hasRange && matchesIfNoneMatch(ifNoneMatch, etag)) {
    return new Response(null, { status: 304, headers })
  }

  if (hasRange) {
    return serveAssetRange(c.env, userId, assetId, rangeHeader, metadata.size, headers)
  }

  const result = await createAssetReadStream({ env: c.env, userId, assetId })
  headers.set('Content-Length', String(metadata.size))
  const response = new Response(result.body, { status: 200, headers })
  if (publicCache !== null) {
    await publicCache.edgeCache.put(new Request(publicCache.edgeCacheKey), response.clone()).catch(() => undefined)
  }
  return response
}
