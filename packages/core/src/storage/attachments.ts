import type { AssetDbType } from '@liteuni/litekeep-db/schema'
import type { ZAssetType } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { AssetTypes } from '@liteuni/litekeep-db/schema'
import { humanFriendlyNameForAssertType } from '@liteuni/litekeep-shared/utils/asset-utils'

export { humanFriendlyNameForAssertType }

export function mapDBAssetTypeToUserType(assetType: AssetDbType): ZAssetType {
  switch (assetType) {
    case AssetTypes.LINK_HTML_CONTENT:
      return 'linkHtmlContent'
    case AssetTypes.LINK_SCREENSHOT:
      return 'screenshot'
    case AssetTypes.LINK_PDF:
      return 'pdf'
    case AssetTypes.ASSET_SCREENSHOT:
      return 'assetScreenshot'
    case AssetTypes.LINK_BANNER_IMAGE:
      return 'bannerImage'
    case AssetTypes.LINK_FULL_PAGE_ARCHIVE:
      return 'fullPageArchive'
    case AssetTypes.LINK_VIDEO:
      return 'video'
    case AssetTypes.BOOKMARK_ASSET:
      return 'bookmarkAsset'
    case AssetTypes.LINK_PRECRAWLED_ARCHIVE:
      return 'precrawledArchive'
    case AssetTypes.USER_UPLOADED:
      return 'userUploaded'
    case AssetTypes.AVATAR:
    case AssetTypes.BACKUP:
    case AssetTypes.UNKNOWN:
    default:
      return 'unknown'
  }
}

export function mapSchemaAssetTypeToDB(assetType: ZAssetType): AssetDbType {
  switch (assetType) {
    case 'linkHtmlContent':
      return AssetTypes.LINK_HTML_CONTENT
    case 'screenshot':
      return AssetTypes.LINK_SCREENSHOT
    case 'pdf':
      return AssetTypes.LINK_PDF
    case 'assetScreenshot':
      return AssetTypes.ASSET_SCREENSHOT
    case 'bannerImage':
      return AssetTypes.LINK_BANNER_IMAGE
    case 'fullPageArchive':
      return AssetTypes.LINK_FULL_PAGE_ARCHIVE
    case 'video':
      return AssetTypes.LINK_VIDEO
    case 'bookmarkAsset':
      return AssetTypes.BOOKMARK_ASSET
    case 'precrawledArchive':
      return AssetTypes.LINK_PRECRAWLED_ARCHIVE
    case 'userUploaded':
      return AssetTypes.USER_UPLOADED
    case 'avatar':
    case 'unknown':
    default:
      return AssetTypes.UNKNOWN
  }
}

const attachableAssetTypes: Record<ZAssetType, boolean> = {
  screenshot: true,
  pdf: true,
  assetScreenshot: true,
  fullPageArchive: false,
  precrawledArchive: true,
  bannerImage: true,
  video: true,
  bookmarkAsset: false,
  linkHtmlContent: false,
  userUploaded: true,
  avatar: false,
  unknown: false,
}

const detachableAssetTypes: Record<ZAssetType, boolean> = {
  screenshot: true,
  pdf: true,
  assetScreenshot: true,
  fullPageArchive: true,
  precrawledArchive: true,
  bannerImage: true,
  video: true,
  bookmarkAsset: false,
  linkHtmlContent: false,
  userUploaded: true,
  avatar: false,
  unknown: false,
}

export function isAllowedToAttachAsset(type: ZAssetType): boolean {
  return attachableAssetTypes[type]
}

export function isAllowedToDetachAsset(type: ZAssetType): boolean {
  return detachableAssetTypes[type]
}
