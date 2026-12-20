import type { Buffer } from 'node:buffer'
import fs from 'node:fs'
import process from 'node:process'
import { ASSET_TYPES } from '@liteuni/litekeep-shared/assetdb'
import logger from '@liteuni/litekeep-shared/logger'

const bannerMaxWidth = 1200
const bannerMaxInputPixels = 50_000_000

// Prebuilt Linux x64 binaries for sharp/libvips require x86-64-v2 flags
const x8664V2Flags = ['cx16', 'lahf_lm', 'popcnt', 'ssse3', 'sse4_1', 'sse4_2'] as const

let sharpCpuSupported: boolean | undefined
let sharpConfigured = false

function isSharpCpuSupported(): boolean {
  if (sharpCpuSupported !== undefined) {
    return sharpCpuSupported
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    sharpCpuSupported = true
    return true
  }
  try {
    const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8')
    const match = /^flags[ \t]*:([^\r\n]*)/m.exec(cpuinfo)
    if (!match) {
      sharpCpuSupported = true
    } else {
      const flags = new Set(match[1].trim().split(/\s+/))
      sharpCpuSupported = x8664V2Flags.every(flag => flags.has(flag))
    }
  } catch {
    sharpCpuSupported = true
  }
  if (!sharpCpuSupported) {
    logger.warn(
      'Disabling banner image optimization: CPU lacks x86-64-v2 (SSE4.2) support required by sharp/libvips. Original banner images will be stored as-is.',
    )
  }
  return sharpCpuSupported
}

/** Downscales and converts JPEG/PNG banner images to WebP when smaller, or returns null */
export async function optimizeBannerImage(
  image: Buffer,
  contentType: string,
): Promise<{ image: Buffer; contentType: string } | null> {
  if (contentType !== ASSET_TYPES.IMAGE_JPEG && contentType !== ASSET_TYPES.IMAGE_PNG) {
    return null
  }
  if (!isSharpCpuSupported()) {
    return null
  }
  try {
    const { default: sharp } = await import('sharp')
    if (!sharpConfigured) {
      // Cap libvips cache and threadpool to contain RSS growth in workers
      sharp.cache(false)
      sharp.concurrency(1)
      sharpConfigured = true
    }
    const pipeline = sharp(image, {
      limitInputPixels: bannerMaxInputPixels,
    })
    const metadata = await pipeline.metadata()
    if ((metadata.pages ?? 1) > 1) {
      return null
    }
    const optimized = await pipeline
      .rotate()
      .resize({ width: bannerMaxWidth, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
    if (optimized.byteLength >= image.byteLength) {
      return null
    }
    return { image: optimized, contentType: ASSET_TYPES.IMAGE_WEBP }
  } catch (e) {
    logger.warn(`Failed to optimize the banner image: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}
