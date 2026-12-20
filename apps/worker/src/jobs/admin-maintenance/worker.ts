import type { ZAdminMaintenanceTask } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  AdminMaintenanceQueue,
  ASSET_TYPES,
  Bookmark,
  buildImpersonatingAuthedContext,
  deleteAsset,
  isAppError,
  listAllAssets,
  newAssetId,
  QuotaService,
  saveAsset,
} from '@liteuni/litekeep-core'
import { sqlByteLength } from '@liteuni/litekeep-db'
import { assets, AssetTypes, bookmarkLinks, bookmarks, users } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { and, asc, count, eq, gt, isNotNull, isNull } from 'drizzle-orm'

const textEncoder = new TextEncoder()
const migrateBatchSize = 25
const purgeBatchSize = 50

async function runTidyAssets(
  env: LitekeepEnv,
  db: DB,
  args: { cleanDanglingAssets: boolean; syncAssetMetadata: boolean },
) {
  for await (const asset of listAllAssets(env, { includeMetadata: args.syncAssetMetadata })) {
    const dbRow = await db.query.assets.findFirst({ where: eq(assets.id, asset.assetId) })
    if (!dbRow) {
      if (args.cleanDanglingAssets) {
        await deleteAsset({ env, userId: asset.userId, assetId: asset.assetId })
      }
      continue
    }
    if (args.syncAssetMetadata) {
      await db
        .update(assets)
        .set({ contentType: asset.contentType, fileName: asset.fileName, size: asset.size })
        .where(eq(assets.id, asset.assetId))
    }
  }
}

async function migrateSingleLinkHtml(
  env: LitekeepEnv,
  db: DB,
  row: { bookmarkId: string; userId: string; htmlContent: string | null },
  threshold: number,
): Promise<void> {
  if (row.htmlContent === null) {
    return
  }
  const bytes = textEncoder.encode(row.htmlContent)
  if (bytes.byteLength <= threshold) {
    return
  }
  let quotaApproved
  try {
    quotaApproved = await QuotaService.checkStorageQuota(db, row.userId, bytes.byteLength, env)
  } catch {
    return
  }
  const assetId = newAssetId()
  await saveAsset({
    env,
    userId: row.userId,
    assetId,
    asset: bytes,
    metadata: { contentType: ASSET_TYPES.TEXT_HTML, fileName: null },
    quotaApproved,
  })
  try {
    await db.batch([
      db
        .update(bookmarkLinks)
        .set({ htmlContent: null, contentAssetId: assetId })
        .where(and(eq(bookmarkLinks.id, row.bookmarkId), isNull(bookmarkLinks.contentAssetId))),
      db.insert(assets).values({
        id: assetId,
        bookmarkId: row.bookmarkId,
        userId: row.userId,
        assetType: AssetTypes.LINK_HTML_CONTENT,
        contentType: ASSET_TYPES.TEXT_HTML,
        size: bytes.byteLength,
        fileName: null,
      }),
    ])
  } catch (error) {
    await deleteAsset({ env, userId: row.userId, assetId }).catch(() => undefined)
    logger.error(
      `[adminMaintenance] Failed to migrate bookmark ${row.bookmarkId}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

async function runMigrateLargeLinkHtml(env: LitekeepEnv, db: DB) {
  const threshold = getServerConfig(env).crawler.htmlContentSizeThreshold
  let cursor: string | undefined

  for (;;) {
    const rows = await db
      .select({
        bookmarkId: bookmarkLinks.id,
        userId: bookmarks.userId,
        htmlContent: bookmarkLinks.htmlContent,
      })
      .from(bookmarkLinks)
      .innerJoin(bookmarks, eq(bookmarkLinks.id, bookmarks.id))
      .where(
        and(
          cursor !== undefined ? gt(bookmarkLinks.id, cursor) : undefined,
          isNotNull(bookmarkLinks.htmlContent),
          isNull(bookmarkLinks.contentAssetId),
          gt(sqlByteLength(bookmarkLinks.htmlContent), threshold),
        ),
      )
      .orderBy(asc(bookmarkLinks.id))
      .limit(migrateBatchSize)

    if (rows.length === 0) {
      break
    }

    for (const row of rows) {
      await migrateSingleLinkHtml(env, db, row, threshold)
    }

    cursor = rows[rows.length - 1].bookmarkId
    if (rows.length < migrateBatchSize) {
      break
    }
  }
}

async function runPurgeBookmarksOverQuota(env: LitekeepEnv, db: DB, userId: string, task: ZAdminMaintenanceTask) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { bookmarkQuota: true },
  })
  if (!user || user.bookmarkQuota === null) {
    return
  }

  const [{ numBookmarks }] = await db
    .select({ numBookmarks: count() })
    .from(bookmarks)
    .where(eq(bookmarks.userId, userId))
  const excess = Math.max(0, numBookmarks - user.bookmarkQuota)
  if (excess === 0) {
    return
  }

  const batch = await db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(eq(bookmarks.userId, userId))
    .orderBy(asc(bookmarks.createdAt), asc(bookmarks.id))
    .limit(Math.min(purgeBatchSize, excess))

  const ctx = await buildImpersonatingAuthedContext(userId, db, env)
  for (const row of batch) {
    try {
      const bookmark = await Bookmark.fromId(ctx, row.id, false)
      await bookmark.delete()
    } catch (error) {
      if (!(isAppError(error) && error.code === 'NOT_FOUND')) {
        throw error
      }
    }
  }

  if (excess > batch.length) {
    await AdminMaintenanceQueue.enqueue(env, task)
  }
}

export async function runAdminMaintenanceJob(env: LitekeepEnv, db: DB, task: ZAdminMaintenanceTask): Promise<void> {
  switch (task.type) {
    case 'tidy_assets':
      await runTidyAssets(env, db, task.args)
      return
    case 'migrate_large_link_html':
      await runMigrateLargeLinkHtml(env, db)
      return
    case 'purge_bookmarks_over_quota':
      await runPurgeBookmarksOverQuota(env, db, task.args.userId, task)
  }
}
