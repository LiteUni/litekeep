import type { CustomTestContext } from '../test-utils'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { accounts, assets, AssetTypes, bookmarks, users } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { WRAPPED_MIN_BOOKMARKS, WRAPPED_YEAR } from '@liteuni/litekeep-shared/wrapped'
import { eq } from 'drizzle-orm'
import { afterAll, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { credentialProviderId, setUserPassword, verifyPasswordHash } from '../../src/auth/index'
import { bookmarksService, highlightsService, listsService, tagsService, usersService } from '../../src/services/index'
import { buildTestContext, createTestUser, defaultBeforeEach, getTestQueueMocks } from '../test-utils'

vi.mock('@liteuni/litekeep-shared/config', async original => {
  const mod = await original<typeof import('@liteuni/litekeep-shared/config')>()
  const nodeFs = await import('node:fs')
  const os = await import('node:os')
  const nodePath = await import('node:path')
  return {
    ...mod,
    default: {
      ...mod.default,
      assetsDir: nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'litekeep-users-test-assets-')),
      auth: {
        ...mod.default.auth,
        emailVerificationRequired: true,
      },
      email: {
        smtp: {
          host: 'test-smtp.example.com',
          port: 587,
          secure: false,
          user: 'test@example.com',
          password: 'test-password',
          from: 'test@example.com',
        },
      },
    },
  }
})

beforeEach<CustomTestContext>(defaultBeforeEach(false))
afterAll(async () => {
  await fs.promises.rm(serverConfig.assetsDir, {
    recursive: true,
    force: true,
  })
})

async function writeAssetFile(userId: string, assetId: string) {
  const assetDir = path.join(serverConfig.assetsDir, userId, assetId)
  await fs.promises.mkdir(assetDir, { recursive: true })
  await fs.promises.writeFile(path.join(assetDir, 'asset.bin'), 'asset')
}

async function assetExists(userId: string, assetId: string) {
  return fs.promises
    .access(path.join(serverConfig.assetsDir, userId, assetId, 'asset.bin'))
    .then(() => true)
    .catch(() => false)
}

describe('users Service', () => {
  it<CustomTestContext>('create user', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'Test123@Test.com',
      password: 'pass1234',
    })

    expect(user.name).toEqual('Test User')
    expect(user.email).toEqual('test123@test.com')

    const dbUser = await db.query.users.findFirst({
      where: eq(users.id, user.id),
    })
    expect(dbUser?.emailVerified).toBe(false)
    expect(dbUser?.bookmarkClickAction).toBe('expand_bookmark_preview')

    const userAccounts = await db.select().from(accounts).where(eq(accounts.userId, user.id))
    expect(userAccounts).toHaveLength(1)
    expect(userAccounts[0].providerId).toBe(credentialProviderId)
    expect(userAccounts[0].accountId).toBe(user.id)
    expect(userAccounts[0].password).not.toBe('pass1234')
    assert(userAccounts[0].password !== null && userAccounts[0].password.length > 0)
    expect(await verifyPasswordHash(userAccounts[0].password, 'pass1234')).toBe(true)
  })

  it<CustomTestContext>('create user without password has no credential account', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'No Password User',
      email: 'nopass@test.com',
    })

    const userAccounts = await db.select().from(accounts).where(eq(accounts.userId, user.id))
    expect(userAccounts).toHaveLength(0)
  })

  it<CustomTestContext>('first user is admin', async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: 'Test User',
      email: 'test123@test.com',
      password: 'pass1234',
    })

    const user2 = await createTestUser(db, {
      name: 'Test User',
      email: 'test124@test.com',
      password: 'pass1234',
    })

    const user3 = await createTestUser(db, {
      name: 'Test User',
      email: 'test125@test.com',
      role: 'admin',
    })

    expect(user1.role).toEqual('admin')
    expect(user2.role).toEqual('user')
    expect(user3.role).toEqual('admin')
  })

  it<CustomTestContext>('unique emails', async ({ db }) => {
    await createTestUser(db, {
      name: 'Test User',
      email: 'test123@test.com',
      password: 'pass1234',
    })

    await expect(async () =>
      createTestUser(db, {
        name: 'Test User',
        email: 'test123@test.com',
        password: 'pass1234',
      }),
    ).rejects.toThrow(/Email is already taken/)

    await expect(async () =>
      createTestUser(db, {
        name: 'Test User',
        email: 'TEST123@test.com',
        password: 'pass1234',
      }),
    ).rejects.toThrow(/Email is already taken/)

    const allAccounts = await db.select().from(accounts)
    expect(allAccounts).toHaveLength(1)
  })

  it<CustomTestContext>('privacy checks', async ({ db }) => {
    const adminUser = await createTestUser(db, {
      name: 'Test User',
      email: 'test123@test.com',
      password: 'pass1234',
    })
    const [user1, user2] = await Promise.all(
      ['test1234@test.com', 'test12345@test.com'].map(async e =>
        createTestUser(db, {
          name: 'Test User',
          email: e,
          password: 'pass1234',
        }),
      ),
    )

    assert(adminUser.role === 'admin')
    assert(user1.role === 'user')
    assert(user2.role === 'user')

    const user2Ctx = buildTestContext(db, user2)

    await expect(async () =>
      usersService.delete(user2Ctx, {
        userId: user1.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await expect(async () => usersService.list(user2Ctx)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })

  it<CustomTestContext>("admins can't delete their own account", async ({ db }) => {
    const adminUser = await createTestUser(db, {
      name: 'Test User',
      email: 'test123@test.com',
      password: 'pass1234',
    })
    assert(adminUser.role === 'admin')

    const adminCtx = buildTestContext(db, adminUser)
    await expect(async () => usersService.delete(adminCtx, { userId: adminUser.id })).rejects.toThrow(
      /Cannot delete own account/,
    )

    const remaining = await db.query.users.findFirst({
      where: eq(users.id, adminUser.id),
    })
    expect(remaining).toBeDefined()
  })

  it<CustomTestContext>('get/update user settings', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'testupdate@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    const settings = await usersService.settings(ctx)
    expect(settings).toEqual({
      bookmarkClickAction: 'expand_bookmark_preview',
      archiveDisplayBehaviour: 'show',
      timezone: 'UTC',
      backupsEnabled: false,
      backupsFrequency: 'weekly',
      backupsRetentionDays: 30,

      readerFontFamily: null,
      readerFontSize: null,
      readerLineHeight: null,

      autoSummarizationEnabled: null,
      autoTaggingEnabled: null,
      curatedTagIds: null,
      inferredTagLang: null,
      tagStyle: 'titlecase-spaces',
    })

    await usersService.updateSettings(ctx, {
      bookmarkClickAction: 'expand_bookmark_preview',
      backupsEnabled: true,
      backupsFrequency: 'daily',
      backupsRetentionDays: 7,

      readerFontFamily: 'serif',
      readerFontSize: 12,
      readerLineHeight: 1.5,

      autoSummarizationEnabled: true,
      autoTaggingEnabled: true,
      inferredTagLang: 'en',
      tagStyle: 'lowercase-underscores',
    })

    const updatedSettings = await usersService.settings(ctx)
    expect(updatedSettings).toEqual({
      bookmarkClickAction: 'expand_bookmark_preview',
      archiveDisplayBehaviour: 'show',
      timezone: 'UTC',
      backupsEnabled: true,
      backupsFrequency: 'daily',
      backupsRetentionDays: 7,

      readerFontFamily: 'serif',
      readerFontSize: 12,
      readerLineHeight: 1.5,

      autoSummarizationEnabled: true,
      autoTaggingEnabled: true,
      curatedTagIds: null,
      inferredTagLang: 'en',
      tagStyle: 'lowercase-underscores',
    })

    await expect(async () => usersService.updateSettings(ctx, {})).rejects.toThrow(/No settings provided/)
  })

  it<CustomTestContext>('update profile name', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'testprofile@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    await usersService.updateProfile(ctx, { name: '  New Name  ' })
    const whoami = await usersService.whoami(ctx)
    expect(whoami.name).toEqual('New Name')
    expect(whoami.email).toEqual('testprofile@test.com')

    await expect(async () => usersService.updateProfile(ctx, { name: '   ' })).rejects.toThrow(/Name can't be empty/)
    await expect(async () => usersService.updateProfile(ctx, { name: '<script>hi</script>' })).rejects.toThrow(
      /invalid characters/,
    )
  })

  it<CustomTestContext>('user stats - empty user', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'stats@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    const stats = await usersService.stats(ctx)

    expect(stats.numBookmarks).toBe(0)
    expect(stats.numFavorites).toBe(0)
    expect(stats.numArchived).toBe(0)
    expect(stats.numTags).toBe(0)
    expect(stats.numLists).toBe(0)
    expect(stats.numHighlights).toBe(0)
    expect(stats.bookmarksByType).toEqual({ link: 0, text: 0, asset: 0 })
    expect(stats.topDomains).toEqual([])
    expect(stats.totalAssetSize).toBe(0)
    expect(stats.assetsByType).toEqual([])
    expect(stats.tagUsage).toEqual([])
    expect(stats.bookmarkingActivity.thisWeek).toBe(0)
    expect(stats.bookmarkingActivity.thisMonth).toBe(0)
    expect(stats.bookmarkingActivity.thisYear).toBe(0)
    expect(stats.bookmarkingActivity.byHour).toHaveLength(24)
    expect(stats.bookmarkingActivity.byDayOfWeek).toHaveLength(7)

    stats.bookmarkingActivity.byHour.forEach((hour, index) => {
      expect(hour.hour).toBe(index)
      expect(hour.count).toBe(0)
    })
    stats.bookmarkingActivity.byDayOfWeek.forEach((day, index) => {
      expect(day.day).toBe(index)
      expect(day.count).toBe(0)
    })
  })

  it<CustomTestContext>('user stats - with data', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'statsdata@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    const bookmark1 = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/page1',
      type: BookmarkTypes.LINK,
    })

    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com/search',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.createBookmark(ctx, {
      text: 'Test note content',
      type: BookmarkTypes.TEXT,
    })

    const tag1 = await tagsService.create(ctx, { name: 'tech' })
    const tag2 = await tagsService.create(ctx, { name: 'work' })

    await listsService.create(ctx, {
      name: 'Test List',
      icon: '📚',
      type: 'manual',
    })

    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark1.id,
      archived: true,
    })

    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark2.id,
      favourited: true,
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark1.id,
      attach: [{ tagId: tag1.id }],
      detach: [],
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagId: tag1.id }, { tagId: tag2.id }],
      detach: [],
    })

    await highlightsService.create(ctx, {
      bookmarkId: bookmark1.id,
      startOffset: 0,
      endOffset: 10,
      text: 'highlighted text',
      note: 'test note',
    })

    await db.insert(assets).values([
      {
        id: 'asset1',
        assetType: AssetTypes.LINK_SCREENSHOT,
        size: 1024,
        contentType: 'image/png',
        bookmarkId: bookmark1.id,
        userId: user.id,
      },
      {
        id: 'asset2',
        assetType: AssetTypes.LINK_BANNER_IMAGE,
        size: 2048,
        contentType: 'image/jpeg',
        bookmarkId: bookmark2.id,
        userId: user.id,
      },
    ])

    const stats = await usersService.stats(ctx)

    expect(stats.numBookmarks).toBe(3)
    expect(stats.numFavorites).toBe(1)
    expect(stats.numArchived).toBe(1)
    expect(stats.numTags).toBe(2)
    expect(stats.numLists).toBe(1)
    expect(stats.numHighlights).toBe(1)

    expect(stats.bookmarksByType.link).toBe(2)
    expect(stats.bookmarksByType.text).toBe(1)
    expect(stats.bookmarksByType.asset).toBe(0)

    expect(stats.topDomains).toHaveLength(2)
    expect(stats.topDomains.find(d => d.domain === 'example.com')).toBeTruthy()
    expect(stats.topDomains.find(d => d.domain === 'google.com')).toBeTruthy()

    expect(stats.totalAssetSize).toBe(3072)
    expect(stats.assetsByType).toHaveLength(2)

    const screenshotAsset = stats.assetsByType.find(a => a.type === AssetTypes.LINK_SCREENSHOT)
    expect(screenshotAsset?.count).toBe(1)
    expect(screenshotAsset?.totalSize).toBe(1024)

    const bannerAsset = stats.assetsByType.find(a => a.type === AssetTypes.LINK_BANNER_IMAGE)
    expect(bannerAsset?.count).toBe(1)
    expect(bannerAsset?.totalSize).toBe(2048)

    expect(stats.tagUsage).toHaveLength(2)
    const techTag = stats.tagUsage.find(t => t.name === 'tech')
    const workTag = stats.tagUsage.find(t => t.name === 'work')
    expect(techTag?.count).toBe(2)
    expect(workTag?.count).toBe(1)

    expect(stats.bookmarkingActivity.thisWeek).toBe(3)
    expect(stats.bookmarkingActivity.thisMonth).toBe(3)
    expect(stats.bookmarkingActivity.thisYear).toBe(3)

    expect(stats.bookmarkingActivity.byHour).toHaveLength(24)
    expect(stats.bookmarkingActivity.byDayOfWeek).toHaveLength(7)
  })

  it<CustomTestContext>('user stats - privacy isolation', async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: 'User 1',
      email: 'user1@test.com',
      password: 'pass1234',
    })

    const user2 = await createTestUser(db, {
      name: 'User 2',
      email: 'user2@test.com',
      password: 'pass1234',
    })

    const ctx1 = buildTestContext(db, user1)
    const ctx2 = buildTestContext(db, user2)

    const bookmark1 = await bookmarksService.createBookmark(ctx1, {
      url: 'https://user1.com',
      type: BookmarkTypes.LINK,
    })

    const tag1 = await tagsService.create(ctx1, { name: 'user1tag' })

    await bookmarksService.updateTags(ctx1, {
      bookmarkId: bookmark1.id,
      attach: [{ tagId: tag1.id }],
      detach: [],
    })

    const bookmark2 = await bookmarksService.createBookmark(ctx2, {
      url: 'https://user2.com',
      type: BookmarkTypes.LINK,
    })

    const tag2 = await tagsService.create(ctx2, { name: 'user2tag' })

    await bookmarksService.updateTags(ctx2, {
      bookmarkId: bookmark2.id,
      attach: [{ tagId: tag2.id }],
      detach: [],
    })

    const stats1 = await usersService.stats(ctx1)
    const stats2 = await usersService.stats(ctx2)

    expect(stats1.numBookmarks).toBe(1)
    expect(stats1.numTags).toBe(1)
    expect(stats1.topDomains[0]?.domain).toBe('user1.com')
    expect(stats1.tagUsage[0]?.name).toBe('user1tag')

    expect(stats2.numBookmarks).toBe(1)
    expect(stats2.numTags).toBe(1)
    expect(stats2.topDomains[0]?.domain).toBe('user2.com')
    expect(stats2.tagUsage[0]?.name).toBe('user2tag')

    expect(stats1.topDomains.find(d => d.domain === 'user2.com')).toBeFalsy()
    expect(stats2.topDomains.find(d => d.domain === 'user1.com')).toBeFalsy()
  })

  it<CustomTestContext>('user stats - activity time patterns', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'timepatterns@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    const now = new Date()
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    await db
      .insert(bookmarks)
      .values([
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: now,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneDayAgo,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneWeekAgo,
          archived: false,
          favourited: false,
        },
        {
          userId: user.id,
          type: BookmarkTypes.LINK,
          createdAt: oneMonthAgo,
          archived: false,
          favourited: false,
        },
      ])
      .returning()

    const stats = await usersService.stats(ctx)

    expect(stats.bookmarkingActivity.thisWeek).toBeGreaterThanOrEqual(2)
    expect(stats.bookmarkingActivity.thisMonth).toBeGreaterThanOrEqual(3)
    expect(stats.bookmarkingActivity.thisYear).toBe(4)

    expect(stats.bookmarkingActivity.byHour.every(h => typeof h.hour === 'number' && h.hour >= 0 && h.hour <= 23)).toBe(
      true,
    )

    expect(
      stats.bookmarkingActivity.byDayOfWeek.every(d => typeof d.day === 'number' && d.day >= 0 && d.day <= 6),
    ).toBe(true)
  })

  it<CustomTestContext>("user stats - activity in the user's timezone", async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'statstz@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)
    await usersService.updateSettings(ctx, { timezone: 'Asia/Tokyo' })

    await db.insert(bookmarks).values(
      ['2026-03-01T14:00:00Z', '2026-03-01T15:30:00Z', '2026-03-07T03:00:00Z'].map(ts => ({
        userId: user.id,
        type: BookmarkTypes.TEXT,
        createdAt: new Date(ts),
      })),
    )

    const { byHour, byDayOfWeek } = (await usersService.stats(ctx)).bookmarkingActivity

    expect(byHour.filter(h => h.count > 0)).toEqual([
      { hour: 0, count: 1 },
      { hour: 12, count: 1 },
      { hour: 23, count: 1 },
    ])
    expect(byDayOfWeek.filter(d => d.count > 0)).toEqual([
      { day: 0, count: 1 },
      { day: 1, count: 1 },
      { day: 6, count: 1 },
    ])
  })

  it<CustomTestContext>('bookmark counts', async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: 'User 1',
      email: 'counts1@test.com',
      password: 'pass1234',
    })
    const user2 = await createTestUser(db, {
      name: 'User 2',
      email: 'counts2@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user1)

    expect(await usersService.bookmarkCounts(ctx)).toEqual({
      numBookmarks: 0,
      numFavorites: 0,
      numArchived: 0,
    })

    await db.insert(bookmarks).values([
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: false,
        favourited: true,
      },
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: true,
        favourited: true,
      },
      {
        userId: user1.id,
        type: BookmarkTypes.LINK,
        archived: false,
        favourited: false,
      },
      {
        userId: user2.id,
        type: BookmarkTypes.LINK,
        archived: true,
        favourited: true,
      },
    ])

    expect(await usersService.bookmarkCounts(ctx)).toEqual({
      numBookmarks: 3,
      numFavorites: 2,
      numArchived: 1,
    })
  })

  describe('delete Account', () => {
    it<CustomTestContext>('deleteAccount - with password', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'deleteaccount@test.com',
        password: 'pass1234',
      })
      const ctx = buildTestContext(db, user)
      const { SearchIndexingQueue, EmbeddingsQueue } = getTestQueueMocks()
      SearchIndexingQueue.enqueue.mockClear()
      EmbeddingsQueue.enqueue.mockClear()

      await usersService.deleteAccount(ctx, {
        password: 'pass1234',
      })

      const deletedUser = await db.select().from(users).where(eq(users.id, user.id))
      expect(deletedUser).toHaveLength(0)

      expect(SearchIndexingQueue.enqueue).toHaveBeenCalledWith(
        { userId: user.id, type: 'delete_user' },
        expect.anything(),
      )
      expect(EmbeddingsQueue.enqueue).toHaveBeenCalledWith({ userId: user.id, type: 'delete_user' }, expect.anything())
    })

    it<CustomTestContext>('deleteAccount - wrong password', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'wrongdeletepass@test.com',
        password: 'pass1234',
      })
      const ctx = buildTestContext(db, user)

      await expect(async () =>
        usersService.deleteAccount(ctx, {
          password: 'wrongpassword',
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>('deleteAccount - OAuth user (no password)', async ({ db }) => {
      await db.insert(users).values({
        name: 'OAuth User',
        email: 'oauthdelete@test.com',
      })

      const oauthUser = await db
        .select()
        .from(users)
        .where(eq(users.email, 'oauthdelete@test.com'))
        .then(rows => rows[0])

      const ctx = buildTestContext(db, oauthUser)

      await usersService.deleteAccount(ctx, {})

      const deletedUser = await db.select().from(users).where(eq(users.id, oauthUser.id))
      expect(deletedUser).toHaveLength(0)
    })
  })

  describe('update Avatar', () => {
    it<CustomTestContext>('updateAvatar - promotes unknown asset', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Avatar Reject',
        email: 'avatar-reject@test.com',
        password: 'pass1234',
      })
      const ctx = buildTestContext(db, user)

      await db.insert(assets).values({
        id: 'avatar-asset-2',
        assetType: AssetTypes.UNKNOWN,
        userId: user.id,
        contentType: 'image/png',
        size: 12,
        fileName: 'avatar.png',
        bookmarkId: null,
      })

      await usersService.updateAvatar(ctx, { assetId: 'avatar-asset-2' })

      const updatedAsset = await db
        .select()
        .from(assets)
        .where(eq(assets.id, 'avatar-asset-2'))
        .then(rows => rows[0])

      expect(updatedAsset?.assetType).toBe(AssetTypes.AVATAR)
    })

    it<CustomTestContext>('updateAvatar - deletes avatar asset', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Avatar Delete',
        email: 'avatar-delete@test.com',
        password: 'pass1234',
      })
      const ctx = buildTestContext(db, user)

      await db.insert(assets).values({
        id: 'avatar-asset-3',
        assetType: AssetTypes.UNKNOWN,
        userId: user.id,
        contentType: 'image/png',
        size: 12,
        fileName: 'avatar.png',
        bookmarkId: null,
      })
      await writeAssetFile(user.id, 'avatar-asset-3')

      await usersService.updateAvatar(ctx, { assetId: 'avatar-asset-3' })
      await usersService.updateAvatar(ctx, { assetId: null })

      const updatedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id))
        .then(rows => rows[0])
      const remainingAsset = await db
        .select()
        .from(assets)
        .where(eq(assets.id, 'avatar-asset-3'))
        .then(rows => rows[0])

      expect(updatedUser?.image).toBeNull()
      expect(remainingAsset).toBeUndefined()
      expect(await assetExists(user.id, 'avatar-asset-3')).toBe(false)
    })

    it<CustomTestContext>('updateAvatar - does not delete files referenced by an untrusted image', async ({ db }) => {
      const victim = await createTestUser(db, {
        name: 'Avatar Victim',
        email: 'avatar-victim@test.com',
        password: 'pass1234',
      })
      const attacker = await createTestUser(db, {
        name: 'Avatar Attacker',
        email: 'avatar-attacker@test.com',
        password: 'pass1234',
      })
      await writeAssetFile(victim.id, 'victim-asset')
      await db
        .update(users)
        .set({ image: `../${victim.id}/victim-asset` })
        .where(eq(users.id, attacker.id))
      const ctx = buildTestContext(db, attacker)

      await usersService.updateAvatar(ctx, { assetId: null })

      const updatedUser = await db
        .select()
        .from(users)
        .where(eq(users.id, attacker.id))
        .then(rows => rows[0])

      expect(updatedUser?.image).toBeNull()
      expect(await assetExists(victim.id, 'victim-asset')).toBe(true)
    })
  })

  describe('who Am I', () => {
    it<CustomTestContext>('whoami - returns user info', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'whoami@test.com',
        password: 'pass1234',
      })
      const ctx = buildTestContext(db, user)

      const whoami = await usersService.whoami(ctx)

      expect(whoami.id).toBe(user.id)
      expect(whoami.name).toBe('Test User')
      expect(whoami.email).toBe('whoami@test.com')
      expect(whoami.localUser).toBe(true)
    })

    it<CustomTestContext>('whoami - OAuth user', async ({ db }) => {
      await db.insert(users).values({
        name: 'OAuth User',
        email: 'oauthwhoami@test.com',
      })

      const oauthUser = await db
        .select()
        .from(users)
        .where(eq(users.email, 'oauthwhoami@test.com'))
        .then(rows => rows[0])

      await db.insert(accounts).values({
        userId: oauthUser.id,
        providerId: 'custom',
        accountId: 'oauth-account-id',
      })

      const ctx = buildTestContext(db, oauthUser)

      const whoami = await usersService.whoami(ctx)

      expect(whoami.id).toBe(oauthUser.id)
      expect(whoami.name).toBe('OAuth User')
      expect(whoami.email).toBe('oauthwhoami@test.com')
      expect(whoami.localUser).toBe(false)
    })

    it<CustomTestContext>('whoami - becomes local once a password is set', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Late Password',
        email: 'latepassword@test.com',
      })
      const ctx = buildTestContext(db, user)

      expect((await usersService.whoami(ctx)).localUser).toBe(false)

      await setUserPassword(db, user.id, 'pass1234')

      expect((await usersService.whoami(ctx)).localUser).toBe(true)
    })

    it<CustomTestContext>('whoami - credential account without password is not local', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Empty Credential',
        email: 'emptycredential@test.com',
      })
      await db.insert(accounts).values({
        userId: user.id,
        providerId: credentialProviderId,
        accountId: user.id,
        password: null,
      })
      const ctx = buildTestContext(db, user)

      expect((await usersService.whoami(ctx)).localUser).toBe(false)
    })
  })
})

describe('wrapped', () => {
  async function insertBookmarksAt(db: CustomTestContext['db'], userId: string, timestamps: string[]) {
    await db.insert(bookmarks).values(
      timestamps.map(ts => ({
        userId,
        type: BookmarkTypes.TEXT,
        createdAt: new Date(ts),
        archived: false,
        favourited: false,
      })),
    )
  }

  it<CustomTestContext>('is only offered above the threshold', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'wrapped-window@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)

    await insertBookmarksAt(
      db,
      user.id,
      Array.from(
        { length: WRAPPED_MIN_BOOKMARKS - 1 },
        (_, i) => `${WRAPPED_YEAR}-03-${String(i + 1).padStart(2, '0')}T12:00:00Z`,
      ),
    )

    expect(await usersService.hasWrapped(ctx)).toBe(false)

    await insertBookmarksAt(db, user.id, [`${WRAPPED_YEAR}-04-01T12:00:00Z`])
    expect(await usersService.hasWrapped(ctx)).toBe(true)
  })

  it<CustomTestContext>("buckets saves by the user's timezone", async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'wrapped-tz@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user)
    await usersService.updateSettings(ctx, { timezone: 'Asia/Tokyo' })

    const Y = WRAPPED_YEAR
    await insertBookmarksAt(db, user.id, [
      `${Y - 1}-12-31T11:00:00Z`,
      `${Y - 1}-12-31T16:00:00Z`,
      `${Y}-02-28T23:30:00Z`,
      `${Y}-03-01T22:00:00Z`,
      `${Y}-03-02T01:00:00Z`,
      `${Y}-03-02T16:00:00Z`,
      `${Y}-12-31T23:00:00Z`,
    ])

    const stats = await usersService.wrapped(ctx)

    expect(stats.year).toBe(Y)
    expect(stats.totalBookmarks).toBe(5)
    expect(stats.firstBookmark?.createdAt).toEqual(new Date(`${Y - 1}-12-31T16:00:00Z`))
    expect(stats.dailyActivity).toEqual([
      { date: `${Y}-01-01`, count: 1 },
      { date: `${Y}-03-01`, count: 1 },
      { date: `${Y}-03-02`, count: 2 },
      { date: `${Y}-03-03`, count: 1 },
    ])
    expect(stats.mostActiveDay).toEqual({ date: `${Y}-03-02`, count: 2 })
    expect(stats.activeDays).toBe(4)
    expect(stats.longestStreak).toBe(3)
    expect(stats.monthlyActivity[0].count).toBe(1)
    expect(stats.monthlyActivity[2].count).toBe(4)
    expect(stats.hourlyActivity).toHaveLength(24)
    expect(stats.hourlyActivity[1]).toBe(2)
    expect(stats.hourlyActivity[7]).toBe(1)
    expect(stats.hourlyActivity[8]).toBe(1)
    expect(stats.hourlyActivity[10]).toBe(1)
    expect(stats.peakHour).toBe(1)
  })
})
