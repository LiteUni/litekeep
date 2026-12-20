import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { ASSET_TYPES } from '@liteuni/litekeep-shared/assetdb'
import { resolveImagesConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'

const bannerMaxWidth = 1200
const bannerWebpQuality = 80
const defaultHttpImageParams: ReadonlyArray<readonly [string, string]> = [
  ['width', String(bannerMaxWidth)],
  ['quality', String(bannerWebpQuality)],
  ['format', 'webp'],
  ['type', 'webp'],
  ['fit', 'scale-down'],
  ['nocrop', 'true'],
]

async function optimizeViaHttp(
  endpointUrl: string,
  authToken: string | undefined,
  image: Uint8Array,
  contentType: string,
): Promise<Uint8Array> {
  const url = new URL(endpointUrl)
  for (const [key, value] of defaultHttpImageParams) {
    if (!url.searchParams.has(key)) {
      url.searchParams.set(key, value)
    }
  }
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    Accept: 'image/webp, image/*',
  }
  if (authToken !== undefined && authToken !== '') {
    headers.Authorization = `Bearer ${authToken}`
    headers['API-Key'] = authToken
  }
  const response = await fetch(url.toString(), {
    method: 'POST',
    headers,
    body: image as BodyInit,
  })
  if (!response.ok) {
    throw new Error(`HTTP image optimizer returned ${response.status}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

/** Downscales and converts JPEG/PNG banner images to WebP when smaller */
export async function optimizeBannerImage(
  env: LitekeepEnv,
  image: Uint8Array,
  contentType: string,
): Promise<{ image: Uint8Array; contentType: string } | null> {
  const imagesConfig = resolveImagesConfig(env)
  if (!imagesConfig) {
    return null
  }
  if (contentType !== ASSET_TYPES.IMAGE_JPEG && contentType !== ASSET_TYPES.IMAGE_PNG) {
    return null
  }
  try {
    let optimized: Uint8Array
    if (imagesConfig.kind === 'http') {
      optimized = await optimizeViaHttp(imagesConfig.endpointUrl, imagesConfig.authToken, image, contentType)
    } else {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(image)
          controller.close()
        },
      })
      const result = await imagesConfig.binding
        .input(stream)
        .transform({ width: bannerMaxWidth, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: bannerWebpQuality })
      optimized = new Uint8Array(await result.response().arrayBuffer())
    }
    if (optimized.byteLength === 0 || optimized.byteLength >= image.byteLength) {
      return null
    }
    return { image: optimized, contentType: ASSET_TYPES.IMAGE_WEBP }
  } catch (e) {
    logger.warn(`Failed to optimize the banner image: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}
