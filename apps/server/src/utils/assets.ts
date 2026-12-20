import type { assets } from '@liteuni/litekeep-db/schema'
import type { Context } from 'hono'
import {
  ASSET_TYPES,
  SUPPORTED_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
  createAssetReadStream,
  getAssetSize,
  getPresignedAssetUrl,
  humanFriendlyNameForAssertType,
  mapDBAssetTypeToUserType,
  readAssetMetadata,
} from '@liteuni/litekeep-core'
import serverConfig from '@liteuni/litekeep-shared/config'
import { getAlignedExpiry } from '@liteuni/litekeep-shared/signed-tokens'
import { stream } from 'hono/streaming'
import { getExtension } from 'hono/utils/mime'
import { toWebReadableStream } from './upload'

type AssetRecord = Pick<typeof assets.$inferSelect, 'id' | 'userId' | 'assetType' | 'contentType' | 'fileName'>

const assetCacheControl = 'private, max-age=31536000, immutable'
const urlIntervalSeconds = 3600
const urlGraceSeconds = 900
const mediaSessionSeconds = 6 * 3600
const redirectMarginSeconds = 60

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

export async function getAssetDownloadUrl(
  asset: AssetRecord,
  { tokenExpiresAt, download }: { tokenExpiresAt?: number; download?: boolean } = {},
) {
  const alignedExpiry = getAlignedExpiry(urlIntervalSeconds, urlGraceSeconds)
  const defaultExpiry = Math.min(alignedExpiry, tokenExpiresAt ?? alignedExpiry)
  // HTML assets need the sandbox CSP header, and legacy untyped rows may be HTML
  if (
    !serverConfig.assetStore.s3.presignedUrls ||
    asset.contentType === null ||
    asset.contentType === ASSET_TYPES.TEXT_HTML ||
    !SUPPORTED_ASSET_TYPES.has(asset.contentType) ||
    defaultExpiry - Date.now() <= redirectMarginSeconds * 1000
  ) {
    return { url: undefined, expiresAt: defaultExpiry }
  }

  // Video players and PDF viewers issue follow-up Range requests against the redirected URL
  const longSession =
    tokenExpiresAt === undefined &&
    (VIDEO_ASSET_TYPES.has(asset.contentType) || asset.contentType === ASSET_TYPES.APPLICATION_PDF)
  const windowEnd = longSession ? getAlignedExpiry(urlIntervalSeconds, 0) : alignedExpiry - urlGraceSeconds * 1000
  const expiresAt = longSession ? windowEnd + mediaSessionSeconds * 1000 : defaultExpiry
  const start = windowEnd - urlIntervalSeconds * 1000
  const url = await getPresignedAssetUrl({
    userId: asset.userId,
    assetId: asset.id,
    signingDate: new Date(start),
    expiresIn: Math.floor((expiresAt - start) / 1000),
    cacheControl: assetCacheControl,
    contentDisposition: download === true ? attachmentDisposition(asset) : undefined,
  })
  if (url === undefined) {
    return { url: undefined, expiresAt: defaultExpiry }
  }
  const redirectExpiresAt = longSession ? windowEnd : expiresAt - redirectMarginSeconds * 1000
  return { url, expiresAt, redirectExpiresAt }
}

/** Streams an asset with Range support, sandbox CSP, and optional S3 presigned redirects */
export async function serveAsset(c: Context, asset: AssetRecord, tokenExpiresAt?: number) {
  const { id: assetId, userId } = asset
  const download = c.req.query('download') === '1'
  if (c.req.method === 'GET') {
    const { url, redirectExpiresAt } = await getAssetDownloadUrl(asset, {
      tokenExpiresAt,
      download,
    })
    if (url !== undefined) {
      const maxAge = Math.floor((redirectExpiresAt - Date.now()) / 1000)
      c.header('Cache-Control', `private, max-age=${Math.max(0, maxAge)}, must-revalidate`)
      c.header('Referrer-Policy', 'no-referrer')
      return c.redirect(url, 307)
    }
  }

  const [metadata, size] = await Promise.all([
    readAssetMetadata({ userId, assetId }),
    getAssetSize({ userId, assetId }),
  ])

  c.header('Content-type', metadata.contentType)
  if (download) {
    c.header('Content-Disposition', attachmentDisposition(asset))
  }
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Cache-Control', assetCacheControl)
  c.header(
    'Content-Security-Policy',
    [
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
    ].join('; '),
  )

  const range = c.req.header('Range')
  if (range !== undefined && range.length > 0) {
    const parts = range.replace(/bytes=/, '').split('-')
    const start = Number.parseInt(parts[0], 10)
    const end = parts[1].length > 0 ? Number.parseInt(parts[1], 10) : size - 1

    const fStream = await createAssetReadStream({
      userId,
      assetId,
      start,
      end,
    })
    c.status(206)
    c.header('Content-Range', `bytes ${start}-${end}/${size}`)
    c.header('Accept-Ranges', 'bytes')
    c.header('Content-Length', (end - start + 1).toString())
    return stream(c, async s => {
      await s.pipe(toWebReadableStream(fStream))
    })
  }

  const fStream = await createAssetReadStream({ userId, assetId })
  c.status(200)
  c.header('Content-Length', size.toString())
  return stream(c, async s => {
    await s.pipe(toWebReadableStream(fStream))
  })
}
