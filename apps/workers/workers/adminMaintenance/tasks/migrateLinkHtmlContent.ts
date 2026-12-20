import type { ZAdminMaintenanceMigrateLargeLinkHtmlTask } from '@liteuni/litekeep-core'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { Buffer } from 'node:buffer'
import { ASSET_TYPES, deleteAsset, newAssetId, QuotaService, saveAsset } from '@liteuni/litekeep-core'
import { db, sqlByteLength } from '@liteuni/litekeep-db'
import { AssetTypes, bookmarkLinks, bookmarks } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { tryCatch } from '@liteuni/litekeep-shared/utils/try-catch'
import { and, asc, eq, gt, isNotNull, isNull } from 'drizzle-orm'
import { updateAsset } from '../../../workerUtils'

const BATCH_SIZE = 25

interface BookmarkHtmlRow {
  bookmarkId: string
  userId: string
  htmlContent: string
}

async function getBookmarksWithLargeInlineHtml(limit: number, cursor?: string) {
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
        cursor !== undefined && cursor.length > 0 ? gt(bookmarkLinks.id, cursor) : undefined,
        isNotNull(bookmarkLinks.htmlContent),
        isNull(bookmarkLinks.contentAssetId),
        gt(sqlByteLength(bookmarkLinks.htmlContent), serverConfig.crawler.htmlContentSizeThreshold),
      ),
    )
    .orderBy(asc(bookmarkLinks.id))
    .limit(limit)

  return rows.filter((row): row is BookmarkHtmlRow => row.htmlContent !== null)
}

async function migrateBookmarkHtml(bookmark: BookmarkHtmlRow, jobId: string): Promise<boolean> {
  const { bookmarkId, userId, htmlContent } = bookmark

  const contentSize = Buffer.byteLength(htmlContent, 'utf8')

  if (contentSize <= serverConfig.crawler.htmlContentSizeThreshold) {
    logger.debug(
      `[adminMaintenance:migrate_large_link_html][${jobId}] Bookmark ${bookmarkId} inline HTML (${contentSize} bytes) below threshold, skipping`,
    )
    return false
  }

  const { data: quotaApproved, error: quotaError } = await tryCatch(
    QuotaService.checkStorageQuota(db, userId, contentSize),
  )

  if (quotaError !== null || quotaApproved === null) {
    logger.warn(
      `[adminMaintenance:migrate_large_link_html][${jobId}] Skipping bookmark ${bookmarkId} due to storage quota error: ${quotaError?.message}`,
    )
    return false
  }

  const contentBuffer = Buffer.from(htmlContent, 'utf8')
  const assetId = newAssetId()
  const { error: saveError } = await tryCatch(
    saveAsset({
      userId,
      assetId,
      asset: contentBuffer,
      metadata: { contentType: ASSET_TYPES.TEXT_HTML, fileName: null },
      quotaApproved,
    }),
  )

  if (saveError) {
    logger.error(
      `[adminMaintenance:migrate_large_link_html][${jobId}] Failed to persist HTML for bookmark ${bookmarkId} as asset: ${saveError}`,
    )
    await deleteAsset({ userId, assetId }).catch(() => {
      /* ignore */
    })
    return false
  }

  try {
    db.transaction(txn => {
      const res = txn
        .update(bookmarkLinks)
        .set({ htmlContent: null, contentAssetId: assetId })
        .where(and(eq(bookmarkLinks.id, bookmarkId), isNull(bookmarkLinks.contentAssetId)))
        .returning({ id: bookmarkLinks.id })
        .all()

      if (res.length === 0) {
        throw new Error('Failed to update bookmark')
      }

      updateAsset(
        undefined,
        {
          id: assetId,
          bookmarkId,
          userId,
          assetType: AssetTypes.LINK_HTML_CONTENT,
          contentType: ASSET_TYPES.TEXT_HTML,
          size: contentSize,
          fileName: null,
        },
        txn,
      )
    })
  } catch (error) {
    await deleteAsset({ userId, assetId }).catch(() => {
      /* ignore */
    })
    logger.error(
      `[adminMaintenance:migrate_large_link_html][${jobId}] Failed to update bookmark ${bookmarkId} after storing asset: ${error instanceof Error ? error.message : String(error)}`,
    )
    return false
  }

  logger.info(
    `[adminMaintenance:migrate_large_link_html][${jobId}] Migrated inline HTML (${contentSize} bytes) for bookmark ${bookmarkId} to asset ${assetId}`,
  )

  return true
}

async function migrateBookmarkBatch(
  bookmarksToMigrate: Awaited<ReturnType<typeof getBookmarksWithLargeInlineHtml>>,
  jobId: string,
): Promise<number> {
  let migratedCount = 0
  for (const bookmark of bookmarksToMigrate) {
    try {
      const migrated = await migrateBookmarkHtml(bookmark, jobId)
      if (migrated) {
        migratedCount += 1
      }
    } catch (error) {
      logger.error(
        `[adminMaintenance:migrate_large_link_html][${jobId}] Unexpected error migrating bookmark ${bookmark.bookmarkId}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return migratedCount
}

export async function runMigrateLargeLinkHtmlTask(
  job: DequeuedJob<ZAdminMaintenanceMigrateLargeLinkHtmlTask>,
): Promise<void> {
  const jobId = job.id
  let migratedCount = 0
  let cursor: string | undefined

  while (true) {
    if (job.abortSignal.aborted) {
      logger.warn(`[adminMaintenance:migrate_large_link_html][${jobId}] Aborted`)
      break
    }
    const bookmarksToMigrate = await getBookmarksWithLargeInlineHtml(BATCH_SIZE, cursor)

    if (bookmarksToMigrate.length === 0) {
      break
    }

    migratedCount += await migrateBookmarkBatch(bookmarksToMigrate, jobId)
    cursor = bookmarksToMigrate[bookmarksToMigrate.length - 1]?.bookmarkId
  }

  logger.info(
    `[adminMaintenance:migrate_large_link_html][${jobId}] Completed migration. Total bookmarks migrated: ${migratedCount}`,
  )
}
