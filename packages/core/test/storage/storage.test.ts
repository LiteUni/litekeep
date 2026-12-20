import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ASSET_TYPES,
  deleteAsset,
  deleteUserAssets,
  getAssetSize,
  listAllAssets,
  optimizeBannerImage,
  QuotaApproved,
  readAsset,
  readAssetMetadata,
  saveAsset,
} from '../../src/storage/index'
import { createTestEnv, resetTestDB } from '../test-utils'

beforeEach(async () => {
  await resetTestDB()
})

describe('r2 asset storage', () => {
  it('saves, reads with range, inspects metadata, lists, and deletes assets', async () => {
    const env = createTestEnv()
    const payload = new TextEncoder().encode('hello cloudflare r2 storage')
    const quota = QuotaApproved._create('u1', payload.byteLength)

    await saveAsset({
      env,
      userId: 'u1',
      assetId: 'a1',
      asset: payload,
      metadata: { contentType: 'text/plain', fileName: 'hello.txt' },
      quotaApproved: quota,
    })

    const meta = await readAssetMetadata({ env, userId: 'u1', assetId: 'a1' })
    expect(meta.contentType).toBe('text/plain')
    expect(meta.fileName).toBe('hello.txt')
    expect(meta.size).toBe(payload.byteLength)
    expect(await getAssetSize({ env, userId: 'u1', assetId: 'a1' })).toBe(payload.byteLength)

    const slice = await readAsset({ env, userId: 'u1', assetId: 'a1', range: { offset: 6, length: 10 } })
    expect(new TextDecoder().decode(slice.asset)).toBe('cloudflare')

    const listed = []
    for await (const item of listAllAssets(env)) {
      listed.push(item)
    }
    expect(listed).toEqual([
      {
        userId: 'u1',
        assetId: 'a1',
        contentType: 'text/plain',
        fileName: 'hello.txt',
        size: payload.byteLength,
      },
    ])

    await deleteAsset({ env, userId: 'u1', assetId: 'a1' })
    await expect(readAssetMetadata({ env, userId: 'u1', assetId: 'a1' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('saves ReadableStream and ArrayBuffer assets and deletes all assets for a user', async () => {
    const env = createTestEnv()
    const bytes = new TextEncoder().encode('streamed')
    const { readable, writable } = new FixedLengthStream(bytes.byteLength)
    const writer = writable.getWriter()
    void writer.write(bytes).then(async () => writer.close())

    await saveAsset({
      env,
      userId: 'u1',
      assetId: 's1',
      asset: readable,
      metadata: { contentType: 'application/octet-stream' },
      quotaApproved: QuotaApproved._create('u1', 100),
    })
    await saveAsset({
      env,
      userId: 'u1',
      assetId: 'b1',
      asset: bytes.buffer.slice(0),
      metadata: { contentType: 'application/octet-stream' },
      quotaApproved: QuotaApproved._create('u1', 100),
    })
    await saveAsset({
      env,
      userId: 'u2',
      assetId: 'keep',
      asset: bytes,
      metadata: { contentType: 'application/octet-stream' },
      quotaApproved: QuotaApproved._create('u2', 100),
    })

    await deleteUserAssets({ env, userId: 'u1' })
    await expect(readAssetMetadata({ env, userId: 'u1', assetId: 's1' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(readAssetMetadata({ env, userId: 'u1', assetId: 'b1' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await getAssetSize({ env, userId: 'u2', assetId: 'keep' })).toBe(bytes.byteLength)
  })
})

describe('optimizeBannerImage', () => {
  it('returns null when IMAGES binding is unbound or output is not smaller', async () => {
    const input = new Uint8Array([1, 2, 3, 4, 5, 6])
    expect(await optimizeBannerImage(createTestEnv(), input, ASSET_TYPES.IMAGE_PNG)).toBeNull()

    const largerOutput = new Uint8Array(10)
    const envWithImages: LitekeepEnv = createTestEnv({
      IMAGES: {
        input: vi.fn(() => ({
          transform: vi.fn().mockReturnThis(),
          output: vi.fn(async () => ({ response: () => new Response(largerOutput) })),
        })),
      },
    })
    expect(await optimizeBannerImage(envWithImages, input, ASSET_TYPES.IMAGE_PNG)).toBeNull()
  })

  it('returns WebP bytes when IMAGES produces a smaller image', async () => {
    const input = new Uint8Array(100)
    const smaller = new Uint8Array(20)
    const output = vi.fn(async () => ({ response: () => new Response(smaller) }))
    const transform = vi.fn(() => ({ transform, output }))
    const env = createTestEnv({
      IMAGES: {
        input: vi.fn(() => ({ transform, output })),
      },
    })

    const result = await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_JPEG)
    expect(result).toEqual({ image: smaller, contentType: ASSET_TYPES.IMAGE_WEBP })
    expect(transform).toHaveBeenCalledWith({ width: 1200, fit: 'scale-down' })
    expect(output).toHaveBeenCalledWith({ format: 'image/webp', quality: 80 })
  })
})
