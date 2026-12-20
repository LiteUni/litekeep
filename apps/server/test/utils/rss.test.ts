import type { ZPublicBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import { describe, expect, it, vi } from 'vitest'
import { toRss } from '../../src/utils/rss'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

describe('toRss', () => {
  it('renders RSS 2.0 XML via feed for link and asset bookmarks while skipping text bookmarks', () => {
    const bookmarks: ZPublicBookmark[] = [
      {
        id: 'bm-link',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        modifiedAt: null,
        title: 'Example Article',
        description: 'Link summary',
        bannerImageUrl: null,
        tags: ['reading', 'tech'],
        content: {
          type: BookmarkTypes.LINK,
          url: 'https://example.com/post',
          author: 'Ada',
        },
      },
      {
        id: 'bm-asset',
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        modifiedAt: null,
        title: 'Diagram Asset',
        description: null,
        bannerImageUrl: null,
        tags: [],
        content: {
          type: BookmarkTypes.ASSET,
          assetId: 'asset-123',
          assetUrl: '/api/assets/asset-123',
          assetType: 'image',
        },
      },
      {
        id: 'bm-text',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        modifiedAt: null,
        title: 'Plain Note',
        description: null,
        bannerImageUrl: null,
        tags: [],
        content: {
          type: BookmarkTypes.TEXT,
          text: 'Note body',
        },
      },
      {
        id: 'bm-unsafe',
        createdAt: new Date('2026-01-04T00:00:00.000Z'),
        modifiedAt: null,
        title: 'Unsafe Script',
        description: null,
        bannerImageUrl: null,
        tags: [],
        content: {
          type: BookmarkTypes.LINK,
          url: 'javascript:alert(1)',
        },
      },
    ]

    const xml = toRss(
      {
        title: 'Bookmarks from 🚀 Reading',
        description: 'Curated items',
        feedUrl: 'http://localhost:3000/api/v1/rss/lists/list-1',
        siteUrl: 'http://localhost:3000/dashboard/lists/list-1',
      },
      bookmarks,
    )

    expect(xml).toContain('<rss version="2.0"')
    expect(xml).toContain('Bookmarks from 🚀 Reading')
    expect(xml).toContain('Example Article')
    expect(xml).toContain('<link>https://example.com/post</link>')
    expect(xml).toContain('<guid isPermaLink="false">bm-link</guid>')
    expect(xml).toContain('<category>reading</category>')
    expect(xml).toContain('<author>Ada</author>')
    expect(xml).toContain('Diagram Asset')
    expect(xml).toContain('/api/assets/asset-123')
    expect(xml).not.toContain('Plain Note')
    expect(xml).not.toContain('Unsafe Script')
  })
})
