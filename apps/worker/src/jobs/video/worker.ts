import type { ZVideoRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  ASSET_TYPES,
  newAssetId,
  QuotaService,
  saveAsset,
  silentDeleteAsset,
  StorageQuotaError,
} from '@liteuni/litekeep-core'
import { AssetTypes } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getBookmarkDetails, replaceAssetStatements } from '../job-utils'
import { readBodyWithLimit } from '../network'

export async function runVideoJob(env: LitekeepEnv, db: DB, payload: ZVideoRequest): Promise<void> {
  const { bookmarkId, onDemand } = payload
  const config = getServerConfig(env)
  const downloadEnabled = onDemand ? config.crawler.downloadVideoOnDemand : config.crawler.downloadVideo
  if (!downloadEnabled) {
    return
  }

  const downloaderUrl = config.crawler.videoDownloaderUrl
  if (downloaderUrl === undefined || downloaderUrl.length === 0) {
    logger.debug(`[video] VIDEO_DOWNLOADER_URL is unset, skipping bookmark "${bookmarkId}"`)
    return
  }

  const { url, userId, videoAssetId: oldVideoAssetId } = await getBookmarkDetails(db, bookmarkId)
  const maxSizeMb = config.crawler.maxVideoDownloadSize
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.crawler.videoDownloaderToken !== undefined && config.crawler.videoDownloaderToken.length > 0) {
    headers.Authorization = `Bearer ${config.crawler.videoDownloaderToken}`
  }

  const response = await fetch(downloaderUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ url, bookmarkId, maxSizeMb }),
    signal: AbortSignal.timeout(config.crawler.downloadVideoTimeout * 1000),
  })

  if (response.status === 204) {
    logger.info(`[video] External downloader skipped bookmark "${bookmarkId}" (204)`)
    return
  }
  if (!response.ok) {
    throw new Error(`Video downloader request failed with status ${response.status}`)
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    const body = await response.json<{ status?: string }>()
    if (body.status === 'skipped') {
      logger.info(`[video] External downloader skipped bookmark "${bookmarkId}"`)
      return
    }
    throw new Error(`Unexpected JSON response from video downloader: ${JSON.stringify(body)}`)
  }

  const maxBytes = maxSizeMb * 1024 * 1024
  const bytes = await readBodyWithLimit(response, maxBytes)
  if (bytes.byteLength === 0) {
    logger.warn(`[video] External downloader returned empty video for bookmark "${bookmarkId}"`)
    return
  }

  let quotaApproved
  try {
    quotaApproved = await QuotaService.checkStorageQuota(db, userId, bytes.byteLength, env)
  } catch (error) {
    if (error instanceof StorageQuotaError) {
      logger.warn(`[video] Skipping video storage due to quota exceeded: ${error.message}`)
      return
    }
    throw error
  }

  const videoAssetId = newAssetId()
  const videoContentType = contentType.split(';', 1)[0].trim() || ASSET_TYPES.VIDEO_MP4
  await saveAsset({
    env,
    userId,
    assetId: videoAssetId,
    asset: bytes,
    metadata: { contentType: videoContentType },
    quotaApproved,
  })

  const statements = replaceAssetStatements(db, oldVideoAssetId, {
    id: videoAssetId,
    bookmarkId,
    userId,
    assetType: AssetTypes.LINK_VIDEO,
    contentType: videoContentType,
    size: bytes.byteLength,
  })
  await db.batch(statements as [(typeof statements)[number], ...typeof statements])
  await silentDeleteAsset(env, userId, oldVideoAssetId)
}
