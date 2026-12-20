import type { AssetInfo, AssetMetadata, AssetMimeType } from '@liteuni/litekeep-shared/assetdb'
import type {
  LitekeepEnv,
  R2HttpMetadataBinding,
  R2ObjectBodyBinding,
  R2RangeBinding,
} from '@liteuni/litekeep-shared/config'
import type { QuotaApproved } from '@liteuni/litekeep-shared/storage-quota'
import {
  ASSET_TYPES,
  IMAGE_ASSET_TYPES,
  SUPPORTED_ASSET_TYPES,
  SUPPORTED_BOOKMARK_ASSET_TYPES,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
  zAssetMetadataSchema,
} from '@liteuni/litekeep-shared/assetdb'
import logger from '@liteuni/litekeep-shared/logger'
import invariant from 'tiny-invariant'
import { notFound } from '../errors/app-error'

export {
  ASSET_TYPES,
  IMAGE_ASSET_TYPES,
  SUPPORTED_ASSET_TYPES,
  SUPPORTED_BOOKMARK_ASSET_TYPES,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
  zAssetMetadataSchema,
}
export type { AssetInfo, AssetMetadata, AssetMimeType }

const maxR2DeleteBatchSize = 1000

function assetKey(userId: string, assetId: string): string {
  return `${userId}/${assetId}`
}

function isObjectBody(obj: unknown): obj is R2ObjectBodyBinding {
  return obj !== null && typeof obj === 'object' && 'body' in obj && 'arrayBuffer' in obj
}

function toAssetMetadata(httpMetadata?: R2HttpMetadataBinding, customMetadata?: Record<string, string>): AssetMetadata {
  return {
    contentType: httpMetadata?.contentType ?? 'application/octet-stream',
    fileName: customMetadata?.fileName ?? null,
  }
}

export function newAssetId(): string {
  return globalThis.crypto.randomUUID()
}

export async function saveAsset({
  env,
  userId,
  assetId,
  asset,
  metadata,
  quotaApproved,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
  asset: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>
  metadata: AssetMetadata
  quotaApproved: QuotaApproved
}): Promise<void> {
  invariant(quotaApproved.userId === userId, 'QuotaApproved userId mismatch')
  if (!(asset instanceof ReadableStream)) {
    invariant(
      asset.byteLength <= quotaApproved.approvedSize,
      `Asset size (${asset.byteLength}) exceeds quota approved size (${quotaApproved.approvedSize})`,
    )
  }

  await env.ASSETS_BUCKET.put(assetKey(userId, assetId), asset, {
    httpMetadata: { contentType: metadata.contentType },
    customMetadata:
      metadata.fileName !== undefined && metadata.fileName !== null ? { fileName: metadata.fileName } : undefined,
  })
}

export async function readAsset({
  env,
  userId,
  assetId,
  range,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
  range?: R2RangeBinding
}): Promise<{
  asset: Uint8Array
  metadata: AssetMetadata
  size: number
  etag: string
  httpMetadata?: R2HttpMetadataBinding
}> {
  const obj = await env.ASSETS_BUCKET.get(assetKey(userId, assetId), range ? { range } : undefined)
  if (!isObjectBody(obj)) {
    throw notFound('Asset not found')
  }
  const bytes = new Uint8Array(await obj.arrayBuffer())
  return {
    asset: bytes,
    metadata: toAssetMetadata(obj.httpMetadata, obj.customMetadata),
    size: obj.size,
    etag: obj.etag,
    httpMetadata: obj.httpMetadata,
  }
}

export async function createAssetReadStream({
  env,
  userId,
  assetId,
  range,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
  range?: R2RangeBinding
}): Promise<{
  body: ReadableStream<Uint8Array>
  metadata: AssetMetadata
  size: number
  etag: string
  httpMetadata?: R2HttpMetadataBinding
}> {
  const obj = await env.ASSETS_BUCKET.get(assetKey(userId, assetId), range ? { range } : undefined)
  if (!isObjectBody(obj)) {
    throw notFound('Asset not found')
  }
  return {
    body: obj.body as ReadableStream<Uint8Array>,
    metadata: toAssetMetadata(obj.httpMetadata, obj.customMetadata),
    size: obj.size,
    etag: obj.etag,
    httpMetadata: obj.httpMetadata,
  }
}

export async function readAssetMetadata({
  env,
  userId,
  assetId,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
}): Promise<AssetMetadata & { size: number; etag: string; uploaded: Date }> {
  const obj = await env.ASSETS_BUCKET.head(assetKey(userId, assetId))
  if (!obj) {
    throw notFound('Asset not found')
  }
  return {
    ...toAssetMetadata(obj.httpMetadata, obj.customMetadata),
    size: obj.size,
    etag: obj.etag,
    uploaded: obj.uploaded,
  }
}

export async function getAssetSize({
  env,
  userId,
  assetId,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
}): Promise<number> {
  const obj = await env.ASSETS_BUCKET.head(assetKey(userId, assetId))
  if (!obj) {
    throw notFound('Asset not found')
  }
  return obj.size
}

export async function deleteAsset({
  env,
  userId,
  assetId,
}: {
  env: LitekeepEnv
  userId: string
  assetId: string
}): Promise<void> {
  await env.ASSETS_BUCKET.delete(assetKey(userId, assetId))
}

export async function silentDeleteAsset(env: LitekeepEnv, userId: string, assetId: string | undefined): Promise<void> {
  if (assetId === undefined || assetId.length === 0) {
    return
  }
  await deleteAsset({ env, userId, assetId }).catch(err => {
    logger.error(`Failed to delete asset ${assetId} for user ${userId}: ${err}`)
  })
}

export async function deleteUserAssets({ env, userId }: { env: LitekeepEnv; userId: string }): Promise<void> {
  const prefix = `${userId}/`
  let cursor: string | undefined
  for (;;) {
    const listed = await env.ASSETS_BUCKET.list({ prefix, cursor, limit: maxR2DeleteBatchSize })
    if (listed.objects.length > 0) {
      await env.ASSETS_BUCKET.delete(listed.objects.map(o => o.key))
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}

export async function* listAllAssets(env: LitekeepEnv): AsyncGenerator<AssetInfo> {
  let cursor: string | undefined
  for (;;) {
    const listed = await env.ASSETS_BUCKET.list({
      cursor,
      limit: maxR2DeleteBatchSize,
      include: ['httpMetadata', 'customMetadata'],
    } as Parameters<typeof env.ASSETS_BUCKET.list>[0])
    for (const obj of listed.objects) {
      const slashIndex = obj.key.indexOf('/')
      if (slashIndex <= 0 || slashIndex >= obj.key.length - 1) {
        continue
      }
      const userId = obj.key.slice(0, slashIndex)
      const assetId = obj.key.slice(slashIndex + 1)
      const meta = toAssetMetadata(obj.httpMetadata, obj.customMetadata)
      yield {
        userId,
        assetId,
        contentType: meta.contentType,
        fileName: meta.fileName,
        size: obj.size,
      }
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}
