import type { ZAssetType, ZBookmark, ZPublicBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { ApiError, assetsApi, invalidateQueries } from '@/api'
import { toast } from '@/components/ui'

const tenMinutesMs = 10 * 60 * 1000
const activePollMs = 1000
const slowPollMs = 5000

export function toDate(value: Date | string | null | undefined): Date | null {
  if (value === undefined || value === null) {
    return null
  }
  const parsed = value instanceof Date ? value : new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function getErrorMessage(err: unknown): string | null {
  if (err === undefined || err === null) {
    return null
  }
  if (err instanceof Error) {
    return err.message
  }
  return typeof err === 'string' && err.length > 0 ? err : null
}

export function getBookmarkUrl(bookmark: ZBookmark | ZPublicBookmark): string | null {
  const { content } = bookmark
  if (content.type === 'link') {
    return content.url
  }
  if ('sourceUrl' in content) {
    return content.sourceUrl ?? null
  }
  return null
}

function getAssetOrTextTitle(
  content: ZBookmark['content'] | ZPublicBookmark['content'],
  untitledLabel: string,
): string {
  if (content.type === 'asset') {
    const fileTitle = content.fileName?.trim()
    if (fileTitle !== undefined && fileTitle.length > 0) {
      return fileTitle
    }
    const sourceTitle = 'sourceUrl' in content ? content.sourceUrl : null
    if (sourceTitle !== undefined && sourceTitle !== null && sourceTitle.length > 0) {
      return sourceTitle
    }
    return untitledLabel
  }
  if (content.type === 'text') {
    const firstLine = content.text.trim().split('\n')[0]?.trim()
    if (firstLine !== undefined && firstLine.length > 0) {
      return firstLine.slice(0, 100)
    }
  }
  return untitledLabel
}

export function getBookmarkTitle(bookmark: ZBookmark | ZPublicBookmark, untitledLabel: string): string {
  const customTitle = bookmark.title?.trim()
  if (customTitle !== undefined && customTitle.length > 0) {
    return customTitle
  }
  const { content } = bookmark
  if (content.type === 'link') {
    const linkTitle = 'title' in content ? content.title?.trim() : undefined
    return linkTitle !== undefined && linkTitle.length > 0 ? linkTitle : content.url
  }
  return getAssetOrTextTitle(content, untitledLabel)
}

export function getBookmarkHostname(bookmark: ZBookmark | ZPublicBookmark): string | null {
  const rawUrl = getBookmarkUrl(bookmark)
  if (rawUrl === null || rawUrl.length === 0) {
    return null
  }
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

export function getBookmarkAssetUrl(assetId: string, download = false): string {
  return assetsApi.contentUrl(assetId, download)
}

export function getAssetIdByType(bookmark: ZBookmark, assetType: ZAssetType): string | null {
  return bookmark.assets.find(asset => asset.assetType === assetType)?.id ?? null
}

function getLinkContentImageSrc(
  content: Extract<ZBookmark['content'], { type: 'link' }>,
): { src: string; isExternal: boolean } | null {
  if (content.imageAssetId !== undefined && content.imageAssetId !== null) {
    return { src: getBookmarkAssetUrl(content.imageAssetId), isExternal: false }
  }
  if (content.screenshotAssetId !== undefined && content.screenshotAssetId !== null) {
    return { src: getBookmarkAssetUrl(content.screenshotAssetId), isExternal: false }
  }
  if (content.imageUrl !== undefined && content.imageUrl !== null && content.imageUrl.length > 0) {
    return { src: content.imageUrl, isExternal: true }
  }
  return null
}

export function getBookmarkPreviewImageSrc(bookmark: ZBookmark): { src: string; isExternal: boolean } | null {
  const bannerId = getAssetIdByType(bookmark, 'bannerImage')
  if (bannerId !== null) {
    return { src: getBookmarkAssetUrl(bannerId), isExternal: false }
  }
  const { content } = bookmark
  if (content.type === 'link') {
    return getLinkContentImageSrc(content)
  }
  if (content.type === 'asset') {
    const assetId = content.assetType === 'image' ? content.assetId : getAssetIdByType(bookmark, 'assetScreenshot')
    return assetId !== null ? { src: getBookmarkAssetUrl(assetId), isExternal: false } : null
  }
  return null
}

export function getPublicBookmarkImageSrc(bookmark: ZPublicBookmark, publicToken?: string): string | null {
  if (bookmark.bannerImageUrl !== null && bookmark.bannerImageUrl.length > 0) {
    return bookmark.bannerImageUrl
  }
  if (bookmark.content.type === 'asset' && bookmark.content.assetType === 'image') {
    return assetsApi.publicUrl(bookmark.content.assetId, publicToken)
  }
  return null
}

export function isBookmarkCrawling(bookmark: ZBookmark): boolean {
  if (bookmark.content.type !== 'link') {
    return false
  }
  if (bookmark.content.crawlStatus !== undefined && bookmark.content.crawlStatus !== null) {
    return bookmark.content.crawlStatus === 'pending'
  }
  return bookmark.content.crawledAt === null
}

export function isBookmarkCrawlFailure(bookmark: ZBookmark): boolean {
  return bookmark.content.type === 'link' && bookmark.content.crawlStatus === 'failure'
}

export function getBookmarkRefreshMs(bookmark: ZBookmark): number | null {
  const changed = toDate(bookmark.modifiedAt) ?? toDate(bookmark.createdAt)
  const ageMs = changed ? Date.now() - changed.getTime() : tenMinutesMs
  if (ageMs >= tenMinutesMs) {
    return null
  }
  if (isBookmarkCrawling(bookmark)) {
    return activePollMs
  }
  if (bookmark.summarizationStatus === 'pending' || bookmark.taggingStatus === 'pending') {
    return slowPollMs
  }
  return null
}

export function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase()
    let videoId: string | null = null
    if (host === 'youtu.be') {
      videoId = parsed.pathname.slice(1).split('/')[0] ?? null
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v')
      } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
        videoId = parsed.pathname.split('/')[2] ?? null
      }
    }
    if (videoId === null || !/^[\w-]{6,20}$/.test(videoId)) {
      return null
    }
    return `https://www.youtube-nocookie.com/embed/${videoId}`
  } catch {
    return null
  }
}

export function invalidateBookmarkQueries(): void {
  invalidateQueries(['bookmarks'])
  invalidateQueries(['users', 'me', 'bookmark-counts'])
  invalidateQueries(['tags'])
  invalidateQueries(['lists'])
}

export function showApiErrorToast(err: unknown, fallback: string): void {
  toast.error(err instanceof ApiError ? err.message : fallback)
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function safeJsonParse<T>(raw: string | null): T | null {
  if (raw === null || raw.length === 0) {
    return null
  }
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
