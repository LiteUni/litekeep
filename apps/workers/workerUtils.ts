import type { LitekeepDBTransaction } from '@liteuni/litekeep-db'
import { db } from '@liteuni/litekeep-db'
import { assets, AssetTypes, bookmarks } from '@liteuni/litekeep-db/schema'
import { eq } from 'drizzle-orm'

type DBAssetType = typeof assets.$inferInsert
export function updateAsset(oldAssetId: string | undefined, newAsset: DBAssetType, txn: LitekeepDBTransaction) {
  if (oldAssetId !== undefined && oldAssetId.length > 0) {
    txn.delete(assets).where(eq(assets.id, oldAssetId)).run()
  }

  txn.insert(assets).values(newAsset).run()
}

export async function getBookmarkDetails(bookmarkId: string) {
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
