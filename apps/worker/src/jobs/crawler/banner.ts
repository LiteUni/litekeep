import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { ParsedDataURI } from 'data-uri-to-buffer'
import { IMAGE_ASSET_TYPES, optimizeBannerImage } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { dataUriToBuffer } from 'data-uri-to-buffer'
import { readBodyWithLimit, safeFetch } from '../network'
import { normalizeContentType, truncateUrl } from './crawler-utils'

export interface Banner {
  image: Uint8Array
  contentType: string
}

function decodeDataUriImage(url: string, maxBytes: number): Banner | null {
  if (url.length > Math.ceil((maxBytes * 4) / 3) + 1024) {
    logger.warn(`Skipping data URI image: encoded size (${url.length} chars) exceeds max asset size`)
    return null
  }

  let parsed: ParsedDataURI
  try {
    parsed = dataUriToBuffer(url)
  } catch (error) {
    logger.error(`Failed to decode data URI image: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }

  const contentType = normalizeContentType(parsed.type)
  if (contentType === null || !IMAGE_ASSET_TYPES.has(contentType)) {
    logger.warn(`Skipping data URI image with unsupported content type: ${contentType ?? 'unknown'}`)
    return null
  }

  if (parsed.buffer.byteLength > maxBytes) {
    logger.warn(`Skipping data URI image: decoded size (${parsed.buffer.byteLength} bytes) exceeds max asset size`)
    return null
  }

  return { image: new Uint8Array(parsed.buffer), contentType }
}

/** Downloads (or decodes) a banner image and optionally optimizes it to WebP through Cloudflare Images */
export async function downloadAndOptimizeBanner(
  env: LitekeepEnv,
  url: string,
  abortSignal: AbortSignal,
): Promise<Banner | null> {
  const maxBytes = getServerConfig(env).maxAssetSizeMb * 1024 * 1024
  let banner: Banner | null

  if (url.startsWith('data:')) {
    banner = decodeDataUriImage(url, maxBytes)
  } else {
    logger.info(`Downloading banner image from "${truncateUrl(url)}"`)
    const response = await safeFetch(url, { env, signal: abortSignal })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Failed to download banner image: ${response.status}`)
    }
    const contentType = normalizeContentType(response.headers.get('content-type'))
    if (contentType === null || !IMAGE_ASSET_TYPES.has(contentType)) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const image = await readBodyWithLimit(response, maxBytes)
    banner = { image, contentType }
  }

  if (!banner) {
    return null
  }

  const optimized = await optimizeBannerImage(env, banner.image, banner.contentType)
  return optimized ?? banner
}
