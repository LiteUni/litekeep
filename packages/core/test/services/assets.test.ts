import type { CustomTestContext } from '../test-utils'
import type { ZAssetType } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { assets, AssetTypes, bookmarks } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { assetsService, bookmarksService, usersService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('assets Service', () => {
  it<CustomTestContext>('list assets', async ({ ctxFor, db }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)
    const userId = await usersService.whoami(ctx0).then(u => u.id)
    const otherUserId = await usersService.whoami(ctx1).then(u => u.id)

    const older = await bookmarksService.createBookmark(ctx0, {
      url: 'https://older.example.com/article',
      title: 'Older bookmark',
      type: BookmarkTypes.LINK,
    })
    const newer = await bookmarksService.createBookmark(ctx0, {
      text: 'Some note',
      type: BookmarkTypes.TEXT,
    })
    await db
      .update(bookmarks)
      .set({ createdAt: new Date('2020-01-01') })
      .where(eq(bookmarks.id, older.id))
    await db
      .update(bookmarks)
      .set({ createdAt: new Date('2024-01-01') })
      .where(eq(bookmarks.id, newer.id))
    await db.insert(assets).values([
      {
        id: 'big',
        assetType: AssetTypes.LINK_SCREENSHOT,
        bookmarkId: older.id,
        size: 300,
        userId,
      },
      {
        id: 'medium',
        assetType: AssetTypes.ASSET_SCREENSHOT,
        bookmarkId: newer.id,
        size: 200,
        userId,
      },
      {
        id: 'tiny',
        assetType: AssetTypes.LINK_BANNER_IMAGE,
        bookmarkId: older.id,
        size: 50,
        userId,
      },
      {
        id: 'small',
        assetType: AssetTypes.AVATAR,
        bookmarkId: null,
        size: 100,
        userId,
      },
      {
        id: 'someone-elses',
        assetType: AssetTypes.UNKNOWN,
        bookmarkId: null,
        size: 1000,
        userId: otherUserId,
      },
    ])

    const bySize = await assetsService.list(ctx0, { limit: 2 })
    expect(bySize.assets.map(a => a.id)).toEqual(['big', 'medium'])
    expect(bySize.totalCount).toEqual(4)
    expect(bySize.totalSize).toEqual(650)
    expect(bySize.nextCursor).toEqual(2)
    expect(bySize.assets[0]).toMatchObject({
      bookmarkId: older.id,
      bookmarkTitle: 'Older bookmark',
      bookmarkUrl: 'https://older.example.com/article',
    })
    expect(bySize.assets[1]).toMatchObject({
      bookmarkId: newer.id,
      bookmarkTitle: null,
      bookmarkUrl: null,
    })

    const bySizeIds: string[] = []
    for (let cursor: number | null | undefined = 1; cursor !== undefined && cursor !== null;) {
      const res: Awaited<ReturnType<typeof assetsService.list>> = await assetsService.list(ctx0, {
        limit: 1,
        cursor,
      })
      bySizeIds.push(...res.assets.map(a => a.id))
      cursor = res.nextCursor
    }
    expect(bySizeIds).toEqual(['big', 'medium', 'small', 'tiny'])

    const byNewest = await assetsService.list(ctx0, {
      limit: 10,
      sortBy: 'newest',
    })
    expect(byNewest.assets.map(a => a.id)).toEqual(['medium', 'big', 'tiny', 'small'])
    expect(byNewest.assets[3]).toMatchObject({
      bookmarkId: null,
      bookmarkTitle: null,
      bookmarkUrl: null,
    })

    for (const limit of [1, 2, 3]) {
      const ids: string[] = []
      let cursor: number | null | undefined = undefined
      do {
        const res: Awaited<ReturnType<typeof assetsService.list>> = await assetsService.list(ctx0, {
          limit,
          cursor,
          sortBy: 'newest',
        })
        ids.push(...res.assets.map(a => a.id))
        cursor = res.nextCursor
      } while (cursor !== undefined && cursor !== null)
      expect(ids).toEqual(['medium', 'big', 'tiny', 'small'])
    }
  })

  it<CustomTestContext>('bookmark details and listings include attachment sizes', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const user = await usersService.whoami(ctx)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/attachment-sizes',
      type: BookmarkTypes.LINK,
    })
    await db.insert(assets).values([
      {
        id: 'archive-with-size',
        assetType: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
        bookmarkId: bookmark.id,
        userId: user.id,
        size: 3 * 1024 * 1024,
      },
      {
        id: 'empty-upload',
        assetType: AssetTypes.USER_UPLOADED,
        bookmarkId: bookmark.id,
        userId: user.id,
        fileName: 'empty.txt',
        size: 0,
      },
    ])

    const details = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark.id,
    })
    const listing = await bookmarksService.getBookmarks(ctx, {})
    for (const result of [details, listing.bookmarks[0]]) {
      expect(result.assets).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'archive-with-size',
            size: 3 * 1024 * 1024,
          }),
          expect.objectContaining({ id: 'empty-upload', size: 0 }),
        ]),
      )
    }
  })

  it<CustomTestContext>('mutate assets', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const userId = await usersService.whoami(ctx).then(u => u.id)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })
    await Promise.all([
      db.insert(assets).values({
        id: 'asset1',
        assetType: AssetTypes.LINK_SCREENSHOT,
        bookmarkId: bookmark.id,
        userId,
      }),
      db.insert(assets).values({
        id: 'asset2',
        assetType: AssetTypes.LINK_BANNER_IMAGE,
        bookmarkId: bookmark.id,
        userId,
      }),
      db.insert(assets).values({
        id: 'asset3',
        assetType: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
        bookmarkId: bookmark.id,
        userId,
      }),
      db.insert(assets).values({
        id: 'asset4',
        assetType: AssetTypes.UNKNOWN,
        bookmarkId: null,
        userId,
      }),
      db.insert(assets).values({
        id: 'asset5',
        assetType: AssetTypes.UNKNOWN,
        bookmarkId: null,
        userId,
      }),
      db.insert(assets).values({
        id: 'asset6',
        assetType: AssetTypes.UNKNOWN,
        bookmarkId: null,
        userId,
      }),
    ])

    const validateAssets = async (
      expected: {
        id: string
        assetType: ZAssetType
        fileName: string | null
      }[],
    ) => {
      const b = await bookmarksService.getBookmark(ctx, {
        bookmarkId: bookmark.id,
      })
      b.assets.sort((a, b) => a.id.localeCompare(b.id))
      expect(b.assets).toEqual(expected.map(asset => ({ ...asset, size: 0 })))
    }

    await assetsService.attachAsset(ctx, {
      bookmarkId: bookmark.id,
      asset: {
        id: 'asset4',
        assetType: 'screenshot',
      },
    })

    await validateAssets([
      { id: 'asset1', assetType: 'screenshot', fileName: null },
      { id: 'asset2', assetType: 'bannerImage', fileName: null },
      { id: 'asset3', assetType: 'fullPageArchive', fileName: null },
      { id: 'asset4', assetType: 'screenshot', fileName: null },
    ])

    await assetsService.replaceAsset(ctx, {
      bookmarkId: bookmark.id,
      oldAssetId: 'asset1',
      newAssetId: 'asset5',
    })

    await validateAssets([
      { id: 'asset2', assetType: 'bannerImage', fileName: null },
      { id: 'asset3', assetType: 'fullPageArchive', fileName: null },
      { id: 'asset4', assetType: 'screenshot', fileName: null },
      { id: 'asset5', assetType: 'screenshot', fileName: null },
    ])

    await assetsService.detachAsset(ctx, {
      bookmarkId: bookmark.id,
      assetId: 'asset4',
    })

    await validateAssets([
      { id: 'asset2', assetType: 'bannerImage', fileName: null },
      { id: 'asset3', assetType: 'fullPageArchive', fileName: null },
      { id: 'asset5', assetType: 'screenshot', fileName: null },
    ])

    await expect(async () =>
      assetsService.replaceAsset(ctx, {
        bookmarkId: bookmark.id,
        oldAssetId: 'asset3',
        newAssetId: 'asset6',
      }),
    ).rejects.toThrow(/You can't attach this type of asset/)
    await expect(async () =>
      assetsService.attachAsset(ctx, {
        bookmarkId: bookmark.id,
        asset: {
          id: 'asset6',
          assetType: 'fullPageArchive',
        },
      }),
    ).rejects.toThrow(/You can't attach this type of asset/)
  })
})
