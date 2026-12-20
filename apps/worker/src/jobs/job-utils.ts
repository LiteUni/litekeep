import type { DB } from '@liteuni/litekeep-db'
import { assets, AssetTypes, bookmarkLinks, bookmarks } from '@liteuni/litekeep-db/schema'
import { and, eq } from 'drizzle-orm'

type DbAssetInsert = typeof assets.$inferInsert

export function clearPendingBookmarkStatuses(db: DB, bookmarkId: string) {
  return [
    db
      .update(bookmarks)
      .set({ taggingStatus: null })
      .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.taggingStatus, 'pending'))),
    db
      .update(bookmarks)
      .set({ summarizationStatus: null })
      .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.summarizationStatus, 'pending'))),
    db
      .update(bookmarks)
      .set({ embeddingStatus: null })
      .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.embeddingStatus, 'pending'))),
  ] as const
}

export async function markCrawlFailureAndClearPending(db: DB, bookmarkId: string): Promise<void> {
  await db.batch([
    db.update(bookmarkLinks).set({ crawlStatus: 'failure' }).where(eq(bookmarkLinks.id, bookmarkId)),
    ...clearPendingBookmarkStatuses(db, bookmarkId),
  ])
}

export function replaceAssetStatements(db: DB, oldAssetId: string | undefined, newAsset: DbAssetInsert) {
  const statements = []
  if (oldAssetId !== undefined && oldAssetId.length > 0) {
    statements.push(db.delete(assets).where(eq(assets.id, oldAssetId)))
  }
  statements.push(db.insert(assets).values(newAsset))
  return statements
}

export async function getBookmarkDetails(db: DB, bookmarkId: string) {
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: true,
      assets: true,
    },
  })

  if (bookmark === undefined || bookmark.link === null || bookmark.link === undefined) {
    throw new Error("The bookmark either doesn't exist or is not a link")
  }

  return {
    url: bookmark.link.url,
    userId: bookmark.userId,
    createdAt: bookmark.createdAt,
    crawledAt: bookmark.link.crawledAt,
    probeMetadataAt: bookmark.link.probeMetadataAt,
    screenshotAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_SCREENSHOT)?.id,
    pdfAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_PDF)?.id,
    imageAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_BANNER_IMAGE)?.id,
    fullPageArchiveAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_FULL_PAGE_ARCHIVE)?.id,
    videoAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_VIDEO)?.id,
    precrawledArchiveAssetId: bookmark.assets.filter(a => a.assetType === AssetTypes.LINK_PRECRAWLED_ARCHIVE).at(-1)
      ?.id,
    contentAssetId: bookmark.assets.find(a => a.assetType === AssetTypes.LINK_HTML_CONTENT)?.id,
  }
}
