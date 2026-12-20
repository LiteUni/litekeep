import type { CustomTestContext } from '../test-utils'
import { accounts, bookmarkAssets, bookmarkLinks, bookmarks, sessions, users } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { authenticateApiKey, credentialProviderId, hasPassword, verifyUserPassword } from '../../src/auth/index'
import { queuePriority } from '../../src/queues/index'
import { adminService, apiKeysService, bookmarksService, usersService } from '../../src/services/index'
import { buildTestContext, createTestUser, defaultBeforeEach, getTestQueueMocks } from '../test-utils'

const adminJobMocks = vi.hoisted(() => ({
  searchClearIndex: vi.fn(async () => undefined),
  vectorClearIndex: vi.fn(async () => undefined),
  getSearchClient: vi.fn(),
  getVectorStoreClient: vi.fn(),
}))

vi.mock('@liteuni/litekeep-shared/search', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-shared/search')>()),
  getSearchClient: adminJobMocks.getSearchClient,
}))

vi.mock('@liteuni/litekeep-shared/vector-store', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-shared/vector-store')>()),
  getVectorStoreClient: adminJobMocks.getVectorStoreClient,
}))

const testQueueMocks = getTestQueueMocks()

beforeEach<CustomTestContext>(async context => {
  vi.clearAllMocks()
  await defaultBeforeEach(true)(context)
})

describe('admin Service', () => {
  describe('bulk bookmark jobs', () => {
    const now = new Date('2026-07-26T12:00:00.000Z')

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(now)
      adminJobMocks.getSearchClient.mockResolvedValue({
        clearIndex: adminJobMocks.searchClearIndex,
      })
      adminJobMocks.getVectorStoreClient.mockResolvedValue({
        clearIndex: adminJobMocks.vectorClearIndex,
      })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    async function getAdminCtx(db: CustomTestContext['db']) {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'bulk-jobs-admin@test.com',
          role: 'admin',
        })
        .returning()
      return buildTestContext(db, adminUser, { type: 'internal' })
    }

    async function setModifiedAt(db: CustomTestContext['db'], bookmarkId: string, modifiedAt: Date) {
      await db.update(bookmarks).set({ modifiedAt }).where(eq(bookmarks.id, bookmarkId))
    }

    it<CustomTestContext>('combines modifiedWithinSeconds with the inference status filter', async ({ ctxFor, db }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [oldPending, recentPending, recentSuccess] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          text: 'old pending',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'recent pending',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'recent success',
          type: BookmarkTypes.TEXT,
        }),
      ])
      await Promise.all([
        setModifiedAt(db, oldPending.id, new Date(now.getTime() - 2 * 60 * 60 * 1000)),
        setModifiedAt(db, recentPending.id, new Date(now.getTime() - 30 * 60 * 1000)),
        db
          .update(bookmarks)
          .set({
            modifiedAt: new Date(now.getTime() - 30 * 60 * 1000),
            taggingStatus: 'success',
          })
          .where(eq(bookmarks.id, recentSuccess.id)),
      ])
      testQueueMocks.OpenAIQueue.enqueue.mockClear()

      await adminService.reRunInferenceOnAllBookmarks(adminCtx, {
        type: 'tag',
        status: 'pending',
        modifiedWithinSeconds: 60 * 60,
      })

      expect(testQueueMocks.OpenAIQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.OpenAIQueue.enqueue).toHaveBeenCalledWith(
        { bookmarkId: recentPending.id, type: 'tag' },
        { priority: queuePriority.low },
      )
    })

    it<CustomTestContext>('filters recrawls using the bookmark modified date', async ({ ctxFor, db }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [oldLink, recentLink] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          url: 'https://old.example.com',
          type: BookmarkTypes.LINK,
        }),
        bookmarksService.createBookmark(userCtx, {
          url: 'https://recent.example.com',
          type: BookmarkTypes.LINK,
        }),
      ])
      await Promise.all([
        setModifiedAt(db, oldLink.id, new Date(now.getTime() - 2 * 60 * 60 * 1000)),
        setModifiedAt(db, recentLink.id, new Date(now.getTime() - 30 * 60 * 1000)),
      ])
      testQueueMocks.LowPriorityCrawlerQueue.enqueue.mockClear()

      await adminService.recrawlLinks(adminCtx, {
        crawlStatus: 'all',
        runInference: false,
        modifiedWithinSeconds: 60 * 60,
      })

      expect(testQueueMocks.LowPriorityCrawlerQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.LowPriorityCrawlerQueue.enqueue).toHaveBeenCalledWith(
        {
          bookmarkId: recentLink.id,
          runInference: false,
        },
        expect.objectContaining({
          priority: queuePriority.low,
        }),
      )
    })

    it<CustomTestContext>('preserves the search index for a time-limited reindex', async ({ ctxFor, db }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [oldBookmark, recentBookmark] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          text: 'old',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'recent',
          type: BookmarkTypes.TEXT,
        }),
      ])
      await Promise.all([
        setModifiedAt(db, oldBookmark.id, new Date(now.getTime() - 2 * 60 * 60 * 1000)),
        setModifiedAt(db, recentBookmark.id, new Date(now.getTime() - 30 * 60 * 1000)),
      ])
      testQueueMocks.triggerSearchReindex.mockClear()

      await adminService.reindexAllBookmarks(adminCtx, {
        modifiedWithinSeconds: 60 * 60,
      })

      expect(adminJobMocks.getSearchClient).not.toHaveBeenCalled()
      expect(testQueueMocks.triggerSearchReindex).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.triggerSearchReindex).toHaveBeenCalledWith(recentBookmark.id, {
        priority: queuePriority.low,
      })
    })

    it<CustomTestContext>('preserves the vector index for time-limited embedding regeneration', async ({
      ctxFor,
      db,
    }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [oldBookmark, recentBookmark] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          text: 'old',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'recent',
          type: BookmarkTypes.TEXT,
        }),
      ])
      await Promise.all([
        setModifiedAt(db, oldBookmark.id, new Date(now.getTime() - 2 * 60 * 60 * 1000)),
        setModifiedAt(db, recentBookmark.id, new Date(now.getTime() - 30 * 60 * 1000)),
      ])
      testQueueMocks.EmbeddingsQueue.enqueue.mockClear()

      await adminService.regenerateAllBookmarkEmbeddings(adminCtx, {
        status: 'all',
        modifiedWithinSeconds: 60 * 60,
      })

      expect(adminJobMocks.getVectorStoreClient).not.toHaveBeenCalled()
      expect(testQueueMocks.EmbeddingsQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.EmbeddingsQueue.enqueue).toHaveBeenCalledWith(
        {
          bookmarkId: recentBookmark.id,
          type: 'embed',
          force: true,
          runTaggingOnComplete: false,
        },
        {
          priority: queuePriority.low,
          groupId: 'admin',
        },
      )
    })

    it<CustomTestContext>('filters asset reprocessing using the bookmark modified date', async ({ ctxFor, db }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [oldAsset, recentAsset] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          text: 'old asset',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'recent asset',
          type: BookmarkTypes.TEXT,
        }),
      ])
      await db.insert(bookmarkAssets).values([
        {
          id: oldAsset.id,
          assetId: 'old-asset-id',
          assetType: 'image',
        },
        {
          id: recentAsset.id,
          assetId: 'recent-asset-id',
          assetType: 'image',
        },
      ])
      await Promise.all([
        setModifiedAt(db, oldAsset.id, new Date(now.getTime() - 2 * 60 * 60 * 1000)),
        setModifiedAt(db, recentAsset.id, new Date(now.getTime() - 30 * 60 * 1000)),
      ])
      testQueueMocks.AssetPreprocessingQueue.enqueue.mockClear()

      await adminService.reprocessAssetsFixMode(adminCtx, {
        modifiedWithinSeconds: 60 * 60,
      })

      expect(testQueueMocks.AssetPreprocessingQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.AssetPreprocessingQueue.enqueue).toHaveBeenCalledWith(
        {
          bookmarkId: recentAsset.id,
          fixMode: true,
        },
        { priority: queuePriority.low },
      )
    })

    it<CustomTestContext>('keeps the existing unbounded reindex behavior', async ({ ctxFor, db }) => {
      const adminCtx = await getAdminCtx(db)
      const userCtx = ctxFor(0)
      const [firstBookmark, secondBookmark] = await Promise.all([
        bookmarksService.createBookmark(userCtx, {
          text: 'first',
          type: BookmarkTypes.TEXT,
        }),
        bookmarksService.createBookmark(userCtx, {
          text: 'second',
          type: BookmarkTypes.TEXT,
        }),
      ])
      testQueueMocks.triggerSearchReindex.mockClear()
      testQueueMocks.EmbeddingsQueue.enqueue.mockClear()

      await adminService.reindexAllBookmarks(adminCtx)
      await adminService.regenerateAllBookmarkEmbeddings(adminCtx, {
        status: 'all',
      })

      expect(adminJobMocks.searchClearIndex).toHaveBeenCalledTimes(1)
      expect(adminJobMocks.vectorClearIndex).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.triggerSearchReindex.mock.calls.map(([bookmarkId]) => bookmarkId).sort()).toEqual(
        [firstBookmark.id, secondBookmark.id].sort(),
      )
      expect(testQueueMocks.EmbeddingsQueue.enqueue.mock.calls.map(([payload]) => payload.bookmarkId).sort()).toEqual(
        [firstBookmark.id, secondBookmark.id].sort(),
      )
    })
  })

  it<CustomTestContext>('admin API key uses granular admin scopes', async ({ ctxFor, db }) => {
    const [adminUser] = await db
      .insert(users)
      .values({
        name: 'Admin User',
        email: 'admin-scoped@test.com',
        role: 'admin',
      })
      .returning()
    const adminSessionCtx = buildTestContext(db, adminUser, {
      type: 'session',
    })

    const bookmark = await bookmarksService.createBookmark(ctxFor(0), {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })

    const scopedKey = await apiKeysService.create(adminSessionCtx, {
      name: 'Admin Read Bookmarks Key',
      scopes: ['admin:bookmarks:read'],
    })
    const authResult = await authenticateApiKey(scopedKey.key, db)
    const apiKeyCtx = buildTestContext(db, authResult.user, {
      type: 'apiKey',
      keyId: authResult.apiKey.keyId,
      scopes: authResult.apiKey.scopes,
    })

    const debugInfo = await adminService.getBookmarkDebugInfo(apiKeyCtx, {
      bookmarkId: bookmark.id,
    })
    expect(debugInfo.id).toEqual(bookmark.id)

    await expect(async () =>
      adminService.adminRetagBookmark(apiKeyCtx, { bookmarkId: bookmark.id }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })

  describe('user management', () => {
    async function createAdmin(db: CustomTestContext['db']) {
      const admin = await createTestUser(db, {
        name: 'Admin User',
        email: 'admin-users@test.com',
        password: 'adminpass123',
        role: 'admin',
      })
      return {
        admin,
        adminCtx: buildTestContext(db, admin, { type: 'session' }),
      }
    }

    async function createSession(db: CustomTestContext['db'], userId: string, token: string) {
      await db.insert(sessions).values({
        userId,
        token,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      })
    }

    it<CustomTestContext>('createUser creates a verified user with a password', async ({ db }) => {
      const { adminCtx } = await createAdmin(db)

      const created = await adminService.createUser(adminCtx, {
        name: 'Created User',
        email: 'Created@Test.com',
        password: 'createdpass123',
        confirmPassword: 'createdpass123',
        role: 'user',
      })

      expect(created.email).toBe('created@test.com')
      expect(created.role).toBe('user')

      const dbUser = await db.query.users.findFirst({
        where: eq(users.id, created.id),
      })
      expect(dbUser?.emailVerified).toBe(true)
      expect(await verifyUserPassword(db, created.id, 'createdpass123')).toBe(true)
    })

    it<CustomTestContext>('getUser looks up a user by id or email', async ({ db }) => {
      const { adminCtx } = await createAdmin(db)
      const target = await createTestUser(db, {
        name: 'Lookup User',
        email: 'lookup@test.com',
        password: 'lookuppass123',
      })

      const byId = await adminService.getUser(adminCtx, { id: target.id })
      expect(byId).toEqual({
        id: target.id,
        name: 'Lookup User',
        email: 'lookup@test.com',
        role: 'user',
        bookmarkQuota: null,
        storageQuota: null,
      })

      const byEmail = await adminService.getUser(adminCtx, {
        email: '  Lookup@Test.com ',
      })
      expect(byEmail.id).toBe(target.id)
    })

    it<CustomTestContext>('getUser fails for unknown users', async ({ db }) => {
      const { adminCtx } = await createAdmin(db)

      await expect(async () => adminService.getUser(adminCtx, { id: 'does-not-exist' })).rejects.toThrow(
        /User not found/,
      )
      await expect(async () => adminService.getUser(adminCtx, { email: 'nobody@test.com' })).rejects.toThrow(
        /User not found/,
      )
    })

    it<CustomTestContext>('non-admins cannot look up users', async ({ db, ctxFor }) => {
      const { admin } = await createAdmin(db)

      await expect(async () => adminService.getUser(ctxFor(0), { id: admin.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    })

    it<CustomTestContext>('resetPassword changes the password and signs the user out', async ({ db }) => {
      const { admin, adminCtx } = await createAdmin(db)
      const target = await createTestUser(db, {
        name: 'Target User',
        email: 'reset-target@test.com',
        password: 'oldpass123',
      })
      await createSession(db, target.id, 'target-session-1')
      await createSession(db, target.id, 'target-session-2')
      await createSession(db, admin.id, 'admin-session')

      await adminService.resetPassword(adminCtx, {
        userId: target.id,
        newPassword: 'newpass123',
        newPasswordConfirm: 'newpass123',
      })

      expect(await verifyUserPassword(db, target.id, 'newpass123')).toBe(true)
      expect(await verifyUserPassword(db, target.id, 'oldpass123')).toBe(false)

      const targetAccounts = await db.select().from(accounts).where(eq(accounts.userId, target.id))
      expect(targetAccounts).toHaveLength(1)

      const targetSessions = await db.select().from(sessions).where(eq(sessions.userId, target.id))
      expect(targetSessions).toHaveLength(0)

      const adminSessions = await db.select().from(sessions).where(eq(sessions.userId, admin.id))
      expect(adminSessions.map(s => s.token)).toEqual(['admin-session'])
    })

    it<CustomTestContext>('resetPassword gives a password to a user without one', async ({ db, ctxFor }) => {
      const { adminCtx } = await createAdmin(db)
      const { id: oauthUserId } = await usersService.whoami(ctxFor(0))
      expect(await hasPassword(db, oauthUserId)).toBe(false)

      await adminService.resetPassword(adminCtx, {
        userId: oauthUserId,
        newPassword: 'newpass123',
        newPasswordConfirm: 'newpass123',
      })

      const credentialAccount = await db.query.accounts.findFirst({
        where: eq(accounts.userId, oauthUserId),
      })
      expect(credentialAccount?.providerId).toBe(credentialProviderId)
      expect(credentialAccount?.accountId).toBe(oauthUserId)
      expect(await verifyUserPassword(db, oauthUserId, 'newpass123')).toBe(true)
    })

    it<CustomTestContext>('resetPassword refuses to reset own password', async ({ db }) => {
      const { admin, adminCtx } = await createAdmin(db)
      await createSession(db, admin.id, 'admin-session')

      await expect(async () =>
        adminService.resetPassword(adminCtx, {
          userId: admin.id,
          newPassword: 'newpass123',
          newPasswordConfirm: 'newpass123',
        }),
      ).rejects.toThrow(/Cannot reset own password/)

      expect(await verifyUserPassword(db, admin.id, 'adminpass123')).toBe(true)
      const adminSessions = await db.select().from(sessions).where(eq(sessions.userId, admin.id))
      expect(adminSessions).toHaveLength(1)
    })

    it<CustomTestContext>('resetPassword fails for unknown users', async ({ db }) => {
      const { adminCtx } = await createAdmin(db)

      await expect(async () =>
        adminService.resetPassword(adminCtx, {
          userId: 'does-not-exist',
          newPassword: 'newpass123',
          newPasswordConfirm: 'newpass123',
        }),
      ).rejects.toThrow(/User not found/)

      const orphanAccounts = await db.select().from(accounts).where(eq(accounts.userId, 'does-not-exist'))
      expect(orphanAccounts).toHaveLength(0)
    })

    it<CustomTestContext>('non-admins cannot reset passwords', async ({ db, ctxFor }) => {
      const target = await createTestUser(db, {
        name: 'Target User',
        email: 'reset-target@test.com',
        password: 'oldpass123',
      })

      await expect(async () =>
        adminService.resetPassword(ctxFor(0), {
          userId: target.id,
          newPassword: 'newpass123',
          newPasswordConfirm: 'newpass123',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })

      expect(await verifyUserPassword(db, target.id, 'oldpass123')).toBe(true)
    })
  })

  describe('getBookmarkDebugInfo', () => {
    it<CustomTestContext>('admin can access bookmark debug info for link bookmark', async ({ ctxFor, db }) => {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'admin',
        })
        .returning()
      const adminCtx = buildTestContext(db, adminUser)

      const bookmark = await bookmarksService.createBookmark(ctxFor(0), {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })

      await db
        .update(bookmarkLinks)
        .set({
          crawlStatus: 'success',
          crawlStatusCode: 200,
          crawledAt: new Date(),
          htmlContent: '<html><body>Test content</body></html>',
          title: 'Test Title',
          description: 'Test Description',
        })
        .where(eq(bookmarkLinks.id, bookmark.id))

      const debugInfo = await adminService.getBookmarkDebugInfo(adminCtx, {
        bookmarkId: bookmark.id,
      })

      expect(debugInfo.id).toEqual(bookmark.id)
      expect(debugInfo.type).toEqual(BookmarkTypes.LINK)
      expect(debugInfo.linkInfo).toBeDefined()
      assert(debugInfo.linkInfo)
      expect(debugInfo.linkInfo.url).toEqual('https://example.com')
      expect(debugInfo.linkInfo.crawlStatus).toEqual('success')
      expect(debugInfo.linkInfo.crawlStatusCode).toEqual(200)
      expect(debugInfo.linkInfo.hasHtmlContent).toEqual(true)
      expect(debugInfo.linkInfo.htmlContentPreview).toBeDefined()
      expect(debugInfo.linkInfo.htmlContentPreview).toContain('Test content')
    })

    it<CustomTestContext>('admin can access bookmark debug info for text bookmark', async ({ ctxFor, db }) => {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'admin',
        })
        .returning()
      const adminCtx = buildTestContext(db, adminUser)

      const bookmark = await bookmarksService.createBookmark(ctxFor(0), {
        text: 'This is a test text bookmark',
        type: BookmarkTypes.TEXT,
      })

      const debugInfo = await adminService.getBookmarkDebugInfo(adminCtx, {
        bookmarkId: bookmark.id,
      })

      expect(debugInfo.id).toEqual(bookmark.id)
      expect(debugInfo.type).toEqual(BookmarkTypes.TEXT)
      expect(debugInfo.textInfo).toBeDefined()
      assert(debugInfo.textInfo)
      expect(debugInfo.textInfo.hasText).toEqual(true)
    })

    it<CustomTestContext>('admin can see bookmark tags in debug info', async ({ ctxFor, db }) => {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'admin',
        })
        .returning()
      const adminCtx = buildTestContext(db, adminUser)
      const userCtx = ctxFor(0)

      const bookmark = await bookmarksService.createBookmark(userCtx, {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateTags(userCtx, {
        bookmarkId: bookmark.id,
        attach: [{ tagName: 'test-tag-1' }, { tagName: 'test-tag-2' }],
        detach: [],
      })

      const debugInfo = await adminService.getBookmarkDebugInfo(adminCtx, {
        bookmarkId: bookmark.id,
      })

      expect(debugInfo.tags).toHaveLength(2)
      expect(debugInfo.tags.map(t => t.name).sort()).toEqual(['test-tag-1', 'test-tag-2'])
      expect(debugInfo.tags[0].attachedBy).toEqual('human')
    })

    it<CustomTestContext>('non-admin user cannot access bookmark debug info', async ({ ctxFor }) => {
      const userCtx = ctxFor(0)
      const bookmark = await bookmarksService.createBookmark(userCtx, {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })

      await expect(async () =>
        adminService.getBookmarkDebugInfo(userCtx, { bookmarkId: bookmark.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it<CustomTestContext>('debug info includes asset URLs with signed tokens', async ({ ctxFor, db }) => {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'admin',
        })
        .returning()
      const adminCtx = buildTestContext(db, adminUser)

      const bookmark = await bookmarksService.createBookmark(ctxFor(0), {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })

      const debugInfo = await adminService.getBookmarkDebugInfo(adminCtx, {
        bookmarkId: bookmark.id,
      })

      expect(debugInfo.assets).toBeDefined()
      expect(Array.isArray(debugInfo.assets)).toBe(true)

      if (debugInfo.assets.length > 0) {
        const asset = debugInfo.assets[0]
        expect(asset.url).toBeDefined()
        expect(asset.url).toContain('/api/public/assets/')
        expect(asset.url).toContain('token=')
      }
    })

    it<CustomTestContext>('debug info truncates HTML content preview', async ({ ctxFor, db }) => {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'admin@test.com',
          role: 'admin',
        })
        .returning()
      const adminCtx = buildTestContext(db, adminUser)

      const bookmark = await bookmarksService.createBookmark(ctxFor(0), {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })

      const largeContent = `<html><body>${'x'.repeat(2000)}</body></html>`
      await db.update(bookmarkLinks).set({ htmlContent: largeContent }).where(eq(bookmarkLinks.id, bookmark.id))

      const debugInfo = await adminService.getBookmarkDebugInfo(adminCtx, {
        bookmarkId: bookmark.id,
      })

      assert(debugInfo.linkInfo)
      expect(debugInfo.linkInfo.htmlContentPreview).toBeDefined()
      expect(debugInfo.linkInfo.htmlContentPreview!.length).toBeLessThanOrEqual(1000)
    })
  })

  describe('purgeBookmarksOverQuota', () => {
    async function setup(db: CustomTestContext['db'], bookmarkQuota: number | null, numBookmarks: number) {
      const [adminUser] = await db
        .insert(users)
        .values({
          name: 'Admin User',
          email: 'purge-admin@test.com',
          role: 'admin',
        })
        .returning()
      const [user] = await db
        .insert(users)
        .values({
          name: 'Over Quota User',
          email: 'over-quota@test.com',
          bookmarkQuota,
        })
        .returning()
      if (numBookmarks > 0) {
        await db.insert(bookmarks).values(
          Array.from({ length: numBookmarks }, (): typeof bookmarks.$inferInsert => ({
            userId: user.id,
            type: BookmarkTypes.TEXT,
          })),
        )
      }
      return {
        adminCtx: buildTestContext(db, adminUser),
        user,
      }
    }

    it<CustomTestContext>('enqueues a purge for users over quota', async ({ db }) => {
      const { adminCtx, user } = await setup(db, 2, 5)

      const res = await adminService.purgeBookmarksOverQuota(adminCtx, {
        userId: user.id,
      })

      expect(res).toEqual({
        numBookmarks: 5,
        bookmarkQuota: 2,
        numBookmarksToDelete: 3,
        enqueued: true,
      })
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).toHaveBeenCalledTimes(1)
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).toHaveBeenCalledWith({
        type: 'purge_bookmarks_over_quota',
        args: { userId: user.id },
      })
    })

    it<CustomTestContext>("dry run doesn't enqueue anything", async ({ db }) => {
      const { adminCtx, user } = await setup(db, 2, 5)

      const res = await adminService.purgeBookmarksOverQuota(adminCtx, {
        userId: user.id,
        dryRun: true,
      })

      expect(res.numBookmarksToDelete).toEqual(3)
      expect(res.enqueued).toEqual(false)
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).not.toHaveBeenCalled()
    })

    it<CustomTestContext>("doesn't enqueue for users within quota", async ({ db }) => {
      const { adminCtx, user } = await setup(db, 5, 5)

      const res = await adminService.purgeBookmarksOverQuota(adminCtx, {
        userId: user.id,
      })

      expect(res.numBookmarksToDelete).toEqual(0)
      expect(res.enqueued).toEqual(false)
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).not.toHaveBeenCalled()
    })

    it<CustomTestContext>('rejects users without a quota and unknown users', async ({ db }) => {
      const { adminCtx, user } = await setup(db, null, 5)

      await expect(async () => adminService.purgeBookmarksOverQuota(adminCtx, { userId: user.id })).rejects.toThrow(
        /bookmark quota/,
      )
      await expect(async () =>
        adminService.purgeBookmarksOverQuota(adminCtx, {
          userId: 'does-not-exist',
        }),
      ).rejects.toThrow(/User not found/)
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).not.toHaveBeenCalled()
    })

    it<CustomTestContext>("non-admins can't purge", async ({ ctxFor, db }) => {
      const { user } = await setup(db, 2, 5)

      await expect(async () =>
        adminService.purgeBookmarksOverQuota(ctxFor(0), { userId: user.id }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    })

    it<CustomTestContext>("can't be triggered through the generic maintenance endpoint", async ({ db }) => {
      const { adminCtx, user } = await setup(db, 2, 5)

      const input: unknown = {
        type: 'purge_bookmarks_over_quota',
        args: { userId: user.id },
      }
      await expect(async () =>
        // @ts-expect-error purge isn't a system maintenance task
        adminService.runAdminMaintenanceTask(adminCtx, input),
      ).rejects.toThrow()
      expect(testQueueMocks.AdminMaintenanceQueue.enqueue).not.toHaveBeenCalled()
    })
  })
})
