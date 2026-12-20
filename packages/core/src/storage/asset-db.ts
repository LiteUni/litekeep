import type {
  AssetInfo,
  AssetMetadata,
  AssetMimeType,
  AssetStore,
  PresignedAssetRequest,
} from '@liteuni/litekeep-shared/assetdb'
import type { QuotaApproved } from '@liteuni/litekeep-shared/storage-quota'
import type { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import fs from 'node:fs'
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
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'
import invariant from 'tiny-invariant'
import { loadAllPlugins } from './plugins'

export {
  ASSET_TYPES,
  IMAGE_ASSET_TYPES,
  SUPPORTED_ASSET_TYPES,
  SUPPORTED_BOOKMARK_ASSET_TYPES,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  VIDEO_ASSET_TYPES,
  zAssetMetadataSchema,
}
export type { AssetInfo, AssetMetadata, AssetMimeType, AssetStore, PresignedAssetRequest }

async function getAssetStore(): Promise<AssetStore> {
  await loadAllPlugins()
  const store = await PluginManager.getClient(PluginType.AssetStore)
  invariant(store, 'No AssetStore plugin is registered')
  return store
}

export function newAssetId(): string {
  return crypto.randomUUID()
}

export async function getPresignedAssetUrl(params: PresignedAssetRequest) {
  const store = await getAssetStore()
  return store.getPresignedUrl?.(params)
}

export async function saveAsset({
  userId,
  assetId,
  asset,
  metadata,
  quotaApproved,
}: {
  userId: string
  assetId: string
  asset: Buffer
  metadata: AssetMetadata
  quotaApproved: QuotaApproved
}): Promise<void> {
  invariant(quotaApproved.userId === userId, 'QuotaApproved userId mismatch')
  invariant(
    asset.byteLength <= quotaApproved.approvedSize,
    `Asset size (${asset.byteLength}) exceeds quota approved size (${quotaApproved.approvedSize})`,
  )

  const store = await getAssetStore()
  await store.saveAsset({ userId, assetId, asset, metadata })
}

export async function saveAssetFromFile({
  userId,
  assetId,
  assetPath,
  metadata,
  quotaApproved,
}: {
  userId: string
  assetId: string
  assetPath: string
  metadata: AssetMetadata
  quotaApproved: QuotaApproved
}): Promise<void> {
  invariant(quotaApproved.userId === userId, 'QuotaApproved userId mismatch')
  const stats = await fs.promises.stat(assetPath)
  invariant(
    stats.size <= quotaApproved.approvedSize,
    `Asset size (${stats.size}) exceeds quota approved size (${quotaApproved.approvedSize})`,
  )

  const store = await getAssetStore()
  await store.saveAssetFromFile({ userId, assetId, assetPath, metadata })
}

export async function readAsset({
  userId,
  assetId,
  start,
  end,
}: {
  userId: string
  assetId: string
  start?: number
  end?: number
}) {
  const store = await getAssetStore()
  return store.readAsset({ userId, assetId, start, end })
}

export async function createAssetReadStream({
  userId,
  assetId,
  start,
  end,
}: {
  userId: string
  assetId: string
  start?: number
  end?: number
}) {
  const store = await getAssetStore()
  return store.createAssetReadStream({ userId, assetId, start, end })
}

export async function readAssetMetadata({ userId, assetId }: { userId: string; assetId: string }) {
  const store = await getAssetStore()
  return store.readAssetMetadata({ userId, assetId })
}

export async function getAssetSize({ userId, assetId }: { userId: string; assetId: string }): Promise<number> {
  const store = await getAssetStore()
  return store.getAssetSize({ userId, assetId })
}

export async function silentDeleteAsset(userId: string, assetId: string | undefined): Promise<void> {
  if (assetId === undefined || assetId.length === 0) {
    return
  }
  await deleteAsset({ userId, assetId }).catch(err => {
    logger.error(`Failed to delete asset ${assetId} for user ${userId}: ${err}`)
  })
}

export async function deleteAsset({ userId, assetId }: { userId: string; assetId: string }): Promise<void> {
  const store = await getAssetStore()
  await store.deleteAsset({ userId, assetId })
}

export async function deleteUserAssets({ userId }: { userId: string }): Promise<void> {
  const store = await getAssetStore()
  await store.deleteUserAssets({ userId })
}

export async function* getAllAssets(): AsyncGenerator<AssetInfo> {
  const store = await getAssetStore()
  yield* store.getAllAssets()
}
