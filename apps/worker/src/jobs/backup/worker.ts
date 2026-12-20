import type { AuthedContext, ZBackupRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { Zippable } from 'fflate'
import {
  Backup,
  BackupQueue,
  buildImpersonatingAuthedContext,
  List,
  maxQueueDelaySeconds,
  newAssetId,
  QuotaService,
  readAsset,
  saveAsset,
} from '@liteuni/litekeep-core'
import { assets, AssetTypes, bookmarksInLists, users } from '@liteuni/litekeep-db/schema'
import { toExportFormat, toExportListFormat } from '@liteuni/litekeep-shared/import-export'
import logger from '@liteuni/litekeep-shared/logger'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { zipSync } from 'fflate'
import { sha256Hex } from '../../utils/encoding'
import { fetchBookmarksInBatches } from './fetch-bookmarks'

const textEncoder = new TextEncoder()

async function fetchBatchListMemberships(
  db: DB,
  manualListIds: string[],
  batchBookmarkIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  if (manualListIds.length === 0 || batchBookmarkIds.length === 0) {
    return map
  }
  const memberships = await db
    .select({ bookmarkId: bookmarksInLists.bookmarkId, listId: bookmarksInLists.listId })
    .from(bookmarksInLists)
    .where(and(inArray(bookmarksInLists.listId, manualListIds), inArray(bookmarksInLists.bookmarkId, batchBookmarkIds)))
  for (const membership of memberships) {
    const existing = map.get(membership.bookmarkId) ?? []
    existing.push(membership.listId)
    map.set(membership.bookmarkId, existing)
  }
  return map
}

async function buildBookmarksExportJson(ctx: AuthedContext): Promise<{ jsonBytes: Uint8Array; bookmarkCount: number }> {
  const allLists = await List.getAllOwned(ctx)
  const exportedLists = allLists.map(list => toExportListFormat(list.asZBookmarkList()))
  const manualListIds = allLists.filter(list => list.asZBookmarkList().type === 'manual').map(list => list.id)
  const exportedBookmarks = []

  for await (const batch of fetchBookmarksInBatches(ctx, 500)) {
    const membershipMap = await fetchBatchListMemberships(
      ctx.db,
      manualListIds,
      batch.map(bookmark => bookmark.id),
    )
    for (const bookmark of batch) {
      const exported = toExportFormat(bookmark, membershipMap.get(bookmark.id) ?? [])
      if (exported.content !== null) {
        exportedBookmarks.push(exported)
      }
    }
  }

  const payload = JSON.stringify({ lists: exportedLists, bookmarks: exportedBookmarks })
  return {
    jsonBytes: textEncoder.encode(payload),
    bookmarkCount: exportedBookmarks.length,
  }
}

function backupAssetEntryName(asset: { id: string; fileName: string | null }): string {
  const safeName = asset.fileName?.replace(/[^\w.-]/g, '_')
  return safeName !== undefined && safeName.length > 0 ? `assets/${asset.id}-${safeName}` : `assets/${asset.id}`
}

async function addUserAssetsToZip(env: LitekeepEnv, db: DB, userId: string, zipEntries: Zippable): Promise<void> {
  const userAssets = await db
    .select({ id: assets.id, fileName: assets.fileName })
    .from(assets)
    .where(and(eq(assets.userId, userId), ne(assets.assetType, AssetTypes.BACKUP)))

  for (const asset of userAssets) {
    try {
      const stored = await readAsset({ env, userId, assetId: asset.id })
      zipEntries[backupAssetEntryName(asset)] = [stored.asset, { level: 0 }]
    } catch (error) {
      logger.warn(
        `[backup] Skipping missing asset ${asset.id}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}

async function deleteExpiredBackups(ctx: AuthedContext, retentionDays: number): Promise<void> {
  const oldBackups = await Backup.findOldBackups(ctx, retentionDays)
  for (const oldBackup of oldBackups) {
    await oldBackup.delete().catch(error => {
      logger.warn(
        `[backup] Failed to delete old backup ${oldBackup.id}: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
  }
}

export async function runBackupJob(env: LitekeepEnv, db: DB, payload: ZBackupRequest): Promise<void> {
  const { userId, backupId } = payload
  const user = await db.query.users.findFirst({
    columns: { id: true, backupsRetentionDays: true },
    where: eq(users.id, userId),
  })
  if (!user) {
    logger.info(`[backup] User ${userId} not found, skipping`)
    return
  }

  let backup: Backup | null = null
  try {
    const ctx = await buildImpersonatingAuthedContext(userId, db, env)
    backup = await (backupId !== undefined && backupId.length > 0 ? Backup.fromId(ctx, backupId) : Backup.create(ctx))

    const { jsonBytes, bookmarkCount } = await buildBookmarksExportJson(ctx)
    const zipEntries: Zippable = {
      'bookmarks.json': [jsonBytes, { level: 1 }],
    }
    await addUserAssetsToZip(env, db, userId, zipEntries)

    const zipBytes = zipSync(zipEntries)
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const fileName = `litekeep-backup-${timestamp}.zip`
    const quotaApproval = await QuotaService.checkStorageQuota(db, userId, zipBytes.byteLength, env)
    const assetId = newAssetId()

    await saveAsset({
      env,
      userId,
      assetId,
      asset: zipBytes,
      metadata: { contentType: 'application/zip', fileName },
      quotaApproved: quotaApproval,
    })

    await db.insert(assets).values({
      id: assetId,
      assetType: AssetTypes.BACKUP,
      size: zipBytes.byteLength,
      contentType: 'application/zip',
      fileName,
      bookmarkId: null,
      userId,
    })

    await backup.update({
      size: zipBytes.byteLength,
      bookmarkCount,
      status: 'success',
      assetId,
    })

    await deleteExpiredBackups(ctx, user.backupsRetentionDays)
  } catch (error) {
    if (backup) {
      await backup
        .update({
          status: 'failure',
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
        })
        .catch(() => undefined)
    }
    throw error
  }
}

/** Schedules daily and weekly user backups with Cloudflare Queue delaySeconds capped at 12h */
export async function scheduleDailyBackups(env: LitekeepEnv, db: DB, now: Date = new Date()): Promise<number> {
  const usersWithBackups = await db.query.users.findMany({
    columns: { id: true, backupsFrequency: true },
    where: eq(users.backupsEnabled, true),
  })

  const currentDay = now.toISOString().split('T')[0]
  let scheduledCount = 0

  for (const user of usersWithBackups) {
    const hash = await sha256Hex(user.id)
    const hashNum = Number.parseInt(hash.substring(0, 8), 16)
    const isDaily = user.backupsFrequency === 'daily'
    const isWeeklyToday = user.backupsFrequency === 'weekly' && hashNum % 7 === now.getUTCDay()
    if (!isDaily && !isWeeklyToday) {
      continue
    }

    const delaySeconds = hashNum % maxQueueDelaySeconds
    await BackupQueue.enqueue(
      env,
      { userId: user.id },
      { delayMs: delaySeconds * 1000, idempotencyKey: `${user.id}-${currentDay}` },
    )
    scheduledCount++
  }

  return scheduledCount
}
