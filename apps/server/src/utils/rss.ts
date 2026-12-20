import type { ZPublicBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import serverConfig from '@liteuni/litekeep-shared/config'
import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import { getAssetUrl } from '@liteuni/litekeep-shared/utils/asset-utils'
import { isAllowedBookmarkUrl } from '@liteuni/litekeep-shared/utils/url'
import { Feed } from 'feed'

/** Converts public list bookmarks into an RSS 2.0 XML document */
export function toRss(
  params: {
    title: string
    description?: string
    feedUrl: string
    siteUrl: string
  },
  bookmarks: ZPublicBookmark[],
): string {
  const feed = new Feed({
    id: params.feedUrl,
    title: params.title,
    description: params.description,
    link: params.siteUrl,
    feedLinks: { rss: params.feedUrl },
    generator: 'LiteKeep',
  })

  for (const bookmark of bookmarks) {
    const link =
      bookmark.content.type === BookmarkTypes.LINK && isAllowedBookmarkUrl(bookmark.content.url)
        ? bookmark.content.url
        : bookmark.content.type === BookmarkTypes.ASSET
          ? `${serverConfig.publicUrl}${getAssetUrl(bookmark.content.assetId)}`
          : null
    if (link === null) {
      continue
    }

    const authorName = bookmark.content.type === BookmarkTypes.LINK ? bookmark.content.author : null
    feed.addItem({
      title: bookmark.title ?? '',
      id: bookmark.id,
      guid: bookmark.id,
      link,
      date: bookmark.createdAt,
      description: bookmark.description ?? '',
      category: bookmark.tags.map(name => ({ name })),
      author: authorName !== undefined && authorName !== null ? [{ name: authorName }] : undefined,
    })
  }

  return feed.rss2()
}
