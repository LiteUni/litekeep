import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { ASSET_TYPES } from '@liteuni/litekeep-shared/assetdb'
import logger from '@liteuni/litekeep-shared/logger'

const bannerMaxWidth = 1200

/** Downscales and converts JPEG/PNG banner images to WebP via Cloudflare Images when smaller */
export async function optimizeBannerImage(
  env: LitekeepEnv,
  image: Uint8Array,
  contentType: string,
): Promise<{ image: Uint8Array; contentType: string } | null> {
  if (!env.IMAGES) {
    return null
  }
  if (contentType !== ASSET_TYPES.IMAGE_JPEG && contentType !== ASSET_TYPES.IMAGE_PNG) {
    return null
  }
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(image)
        controller.close()
      },
    })
    const result = await env.IMAGES.input(stream)
      .transform({ width: bannerMaxWidth, fit: 'scale-down' })
      .output({ format: 'image/webp', quality: 80 })
    const optimized = new Uint8Array(await result.response().arrayBuffer())
    if (optimized.byteLength >= image.byteLength) {
      return null
    }
    return { image: optimized, contentType: ASSET_TYPES.IMAGE_WEBP }
  } catch (e) {
    logger.warn(`Failed to optimize the banner image: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}
