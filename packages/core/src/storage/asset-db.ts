import type { AssetInfo, AssetMetadata, AssetMimeType } from '@liteuni/litekeep-shared/assetdb'
import type {
  LitekeepEnv,
  R2BucketBinding,
  R2HttpMetadataBinding,
  R2ObjectBinding,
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
import { resolveAssetsBucket } from './s3-bucket'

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

  await resolveAssetsBucket(env).put(assetKey(userId, assetId), asset, {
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
  const obj = await resolveAssetsBucket(env).get(assetKey(userId, assetId), range ? { range } : undefined)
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
  const obj = await resolveAssetsBucket(env).get(assetKey(userId, assetId), range ? { range } : undefined)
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
  const obj = await resolveAssetsBucket(env).head(assetKey(userId, assetId))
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
  const obj = await resolveAssetsBucket(env).head(assetKey(userId, assetId))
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
  await resolveAssetsBucket(env).delete(assetKey(userId, assetId))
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
  const bucket = resolveAssetsBucket(env)
  const prefix = `${userId}/`
  let cursor: string | undefined
  for (;;) {
    const listed = await bucket.list({ prefix, cursor, limit: maxR2DeleteBatchSize })
    if (listed.objects.length > 0) {
      await bucket.delete(listed.objects.map(o => o.key))
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}

async function toAssetInfo(
  bucket: R2BucketBinding,
  obj: R2ObjectBinding,
  includeMetadata: boolean,
): Promise<AssetInfo | null> {
  const slashIndex = obj.key.indexOf('/')
  if (slashIndex <= 0 || slashIndex >= obj.key.length - 1) {
    return null
  }
  let httpMetadata = obj.httpMetadata
  let customMetadata = obj.customMetadata
  // S3 ListObjectsV2 omits object metadata, so fetch it via HEAD when requested
  if (includeMetadata && httpMetadata === undefined) {
    const headObj = await bucket.head(obj.key)
    if (!headObj) {
      return null
    }
    httpMetadata = headObj.httpMetadata
    customMetadata = headObj.customMetadata
  }
  const meta = toAssetMetadata(httpMetadata, customMetadata)
  return {
    userId: obj.key.slice(0, slashIndex),
    assetId: obj.key.slice(slashIndex + 1),
    contentType: meta.contentType,
    fileName: meta.fileName,
    size: obj.size,
  }
}

export async function* listAllAssets(
  env: LitekeepEnv,
  options?: { includeMetadata?: boolean },
): AsyncGenerator<AssetInfo> {
  const bucket = resolveAssetsBucket(env)
  const includeMetadata = options?.includeMetadata !== false
  let cursor: string | undefined
  for (;;) {
    const listed = await bucket.list({
      cursor,
      limit: maxR2DeleteBatchSize,
      ...(includeMetadata ? { include: ['httpMetadata', 'customMetadata'] } : {}),
    })
    for (const obj of listed.objects) {
      const info = await toAssetInfo(bucket, obj, includeMetadata)
      if (info !== null) {
        yield info
      }
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}
