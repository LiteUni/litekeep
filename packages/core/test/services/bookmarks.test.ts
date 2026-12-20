import type { AuthedContext } from '../../src/context/index'
import type { CustomTestContext, TestDB } from '../test-utils'
import type { InferenceClient } from '@liteuni/litekeep-shared/inference'
import type { MockInstance } from 'vitest'
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  rssFeedImportsTable,
  tagsOnBookmarks,
  users,
} from '@liteuni/litekeep-db/schema'
import { InferenceClientFactory } from '@liteuni/litekeep-shared/inference'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { authenticateApiKey } from '../../src/auth/index'
import {
  apiKeysService,
  bookmarksService,
  feedsService,
  listsService,
  tagsService,
  usersService,
  WebhooksService,
} from '../../src/services/index'
import { buildTestContext, defaultBeforeEach, getTestQueueMocks } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

async function ctxFromApiKey(db: TestDB, plainKey: string) {
  const { user, apiKey } = await authenticateApiKey(plainKey, db)
  return buildTestContext(db, user, {
    type: 'apiKey',
    keyId: apiKey.keyId,
    scopes: apiKey.scopes,
  })
}

describe('bookmarks Service', () => {
  async function createTestTag(ctx: AuthedContext, tagName: string) {
    const result = await tagsService.create(ctx, { name: tagName })
    return result.id
  }

  async function createTestFeed(ctx: AuthedContext, feedName: string, feedUrl: string) {
    const feed = await feedsService.create(ctx, {
      name: feedName,
      url: feedUrl,
      enabled: true,
    })
    return feed.id
  }

  it<CustomTestContext>('create bookmark', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })

    const res = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark.id,
    })
    assert(res.content.type === BookmarkTypes.LINK)
    expect(res.content.url).toEqual('https://google.com')
    expect(res.favourited).toEqual(false)
    expect(res.archived).toEqual(false)
    expect(res.content.type).toEqual(BookmarkTypes.LINK)
  })

  it<CustomTestContext>('get readable bookmark content as markdown or text', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/article',
      type: BookmarkTypes.LINK,
    })
    await db
      .update(bookmarkLinks)
      .set({
        htmlContent: '<h1>Hello</h1><p>Read <a href="https://example.com/docs">the docs</a>.</p>',
      })
      .where(eq(bookmarkLinks.id, bookmark.id))

    const markdown = await bookmarksService.getBookmarkReadableContent(ctx, {
      bookmarkId: bookmark.id,
      format: 'markdown',
    })
    expect(markdown).toMatchObject({
      bookmarkId: bookmark.id,
      bookmarkType: BookmarkTypes.LINK,
      format: 'markdown',
      content: '# Hello\n\nRead [the docs](https://example.com/docs).',
    })
    expect(markdown.contentVersion).toMatch(/^sha256:[a-f0-9]{64}$/)

    const text = await bookmarksService.getBookmarkReadableContent(ctx, {
      bookmarkId: bookmark.id,
      format: 'text',
    })
    expect(text.content).toContain('HELLO')
    expect(text.content).toContain('Read the docs')
    expect(text.contentVersion).not.toBe(markdown.contentVersion)
  })

  it<CustomTestContext>('api key with read scope can read bookmarks but not write', async ({
    db,
    users: seededUsers,
  }) => {
    const sessionCtx = buildTestContext(db, seededUsers[0], {
      type: 'session',
    })
    await bookmarksService.createBookmark(sessionCtx, {
      type: BookmarkTypes.TEXT,
      text: 'seed bookmark',
    })

    const scopedKey = await apiKeysService.create(sessionCtx, {
      name: 'Read Bookmark Key',
      scopes: ['bookmarks:read', 'users:read'],
    })
    const apiKeyCtx = await ctxFromApiKey(db, scopedKey.key)

    const listRes = await bookmarksService.getBookmarks(apiKeyCtx, {})
    expect(listRes.bookmarks).toHaveLength(1)
    await expect(
      bookmarksService.getBookmarkReadableContent(apiKeyCtx, {
        bookmarkId: listRes.bookmarks[0].id,
        format: 'markdown',
      }),
    ).resolves.toMatchObject({ content: 'seed bookmark' })

    await expect(async () =>
      bookmarksService.createBookmark(apiKeyCtx, {
        type: BookmarkTypes.TEXT,
        text: 'should fail',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it<CustomTestContext>('api key with readwrite scope can read bookmarks', async ({ db, users: seededUsers }) => {
    const sessionCtx = buildTestContext(db, seededUsers[0], {
      type: 'session',
    })
    await bookmarksService.createBookmark(sessionCtx, {
      type: BookmarkTypes.TEXT,
      text: 'seed bookmark',
    })

    const scopedKey = await apiKeysService.create(sessionCtx, {
      name: 'Readwrite Bookmark Key',
      scopes: ['bookmarks:readwrite'],
    })
    const apiKeyCtx = await ctxFromApiKey(db, scopedKey.key)

    const listRes = await bookmarksService.getBookmarks(apiKeyCtx, {})
    expect(listRes.bookmarks).toHaveLength(1)
  })

  it<CustomTestContext>('fullaccess API key can write bookmarks', async ({ db, users: seededUsers }) => {
    const sessionCtx = buildTestContext(db, seededUsers[0], {
      type: 'session',
    })
    const fullAccessKey = await apiKeysService.create(sessionCtx, {
      name: 'Full Access Bookmark Key',
    })
    const apiKeyCtx = await ctxFromApiKey(db, fullAccessKey.key)

    const created = await bookmarksService.createBookmark(apiKeyCtx, {
      type: BookmarkTypes.TEXT,
      text: 'allowed',
    })

    expect(created.content.type).toBe(BookmarkTypes.TEXT)
  })

  it<CustomTestContext>('delete bookmark', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })

    const { SearchIndexingQueue, EmbeddingsQueue } = getTestQueueMocks()
    SearchIndexingQueue.enqueue.mockClear()
    EmbeddingsQueue.enqueue.mockClear()

    await bookmarksService.deleteBookmark(ctx, { bookmarkId: bookmark.id })

    await expect(async () => bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })).rejects.toThrow(
      /Bookmark not found/,
    )

    const { id: userId } = await usersService.whoami(ctx)
    const expectedJob = { bookmarkId: bookmark.id, type: 'delete', userId }
    expect(SearchIndexingQueue.enqueue).toHaveBeenCalledWith(ctx.env, expectedJob, expect.anything())
    expect(EmbeddingsQueue.enqueue).toHaveBeenCalledWith(ctx.env, expectedJob, expect.anything())
  })

  it<CustomTestContext>('update bookmark', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark.id,
      archived: true,
      favourited: true,
    })

    let res = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark.id,
    })
    expect(res.archived).toBeTruthy()
    expect(res.favourited).toBeTruthy()

    const newDate = new Date(Date.now() - 1000 * 60 * 60 * 24)
    newDate.setMilliseconds(0)
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark.id,
      title: 'New Title',
      note: 'Test Note',
      summary: 'Test Summary',
      createdAt: newDate,
    })

    res = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })
    expect(res.title).toEqual('New Title')
    expect(res.note).toEqual('Test Note')
    expect(res.summary).toEqual('Test Summary')
    expect(res.createdAt).toEqual(newDate)

    const linkUpdateDate = new Date(Date.now() - 1000 * 60 * 60 * 48)
    linkUpdateDate.setMilliseconds(0)
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark.id,
      url: 'https://new-google.com',
      description: 'New Description',
      author: 'New Author',
      publisher: 'New Publisher',
      datePublished: linkUpdateDate,
      dateModified: linkUpdateDate,
    })

    res = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })
    assert(res.content.type === BookmarkTypes.LINK)
    expect(res.content.url).toEqual('https://new-google.com')
    expect(res.content.description).toEqual('New Description')
    expect(res.content.author).toEqual('New Author')
    expect(res.content.publisher).toEqual('New Publisher')
    expect(res.content.datePublished).toEqual(linkUpdateDate)
    expect(res.content.dateModified).toEqual(linkUpdateDate)
  })

  it<CustomTestContext>('update bookmark - non-link type error', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      text: 'Initial text',
      type: BookmarkTypes.TEXT,
    })

    await expect(async () =>
      bookmarksService.updateBookmark(ctx, {
        bookmarkId: bookmark.id,
        url: 'https://should-fail.com',
      }),
    ).rejects.toThrow(/Attempting to set link attributes for non-link type bookmark/)
  })

  it<CustomTestContext>('list bookmarks', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const emptyBookmarks = await bookmarksService.getBookmarks(ctx, {})
    expect(emptyBookmarks.bookmarks.length).toEqual(0)

    const bookmark1 = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })

    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      url: 'https://google2.com',
      type: BookmarkTypes.LINK,
    })

    {
      const listRes = await bookmarksService.getBookmarks(ctx, {})
      expect(listRes.bookmarks.length).toEqual(2)
    }

    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark1.id,
      archived: true,
      favourited: true,
    })

    {
      const listRes = await bookmarksService.getBookmarks(ctx, {
        archived: false,
      })
      expect(listRes.bookmarks.length).toEqual(1)
      expect(listRes.bookmarks[0].id).toEqual(bookmark2.id)
    }

    {
      const listRes = await bookmarksService.getBookmarks(ctx, {
        favourited: true,
      })
      expect(listRes.bookmarks.length).toEqual(1)
      expect(listRes.bookmarks[0].id).toEqual(bookmark1.id)
    }

    {
      const listRes = await bookmarksService.getBookmarks(ctx, {
        archived: true,
      })
      expect(listRes.bookmarks.length).toEqual(1)
      expect(listRes.bookmarks[0].id).toEqual(bookmark1.id)
    }

    {
      const tagId = await createTestTag(ctx, 'testTag')
      await bookmarksService.updateTags(ctx, {
        bookmarkId: bookmark1.id,
        attach: [{ tagId }],
        detach: [],
      })
      const tagResult = await bookmarksService.getBookmarks(ctx, { tagId })
      expect(tagResult.bookmarks.length).toBeGreaterThan(0)
      expect(tagResult.bookmarks.some(b => b.id === bookmark1.id)).toBeTruthy()
    }

    {
      const feedId = await createTestFeed(ctx, 'Test Feed', 'https://rss-feed.com')
      const rssBookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://rss-feed.com',
        type: BookmarkTypes.LINK,
      })
      await db.insert(rssFeedImportsTable).values([
        {
          rssFeedId: feedId,
          entryId: 'entry-id',
          bookmarkId: rssBookmark.id,
        },
      ])
      const rssResult = await bookmarksService.getBookmarks(ctx, {
        rssFeedId: feedId,
      })
      expect(rssResult.bookmarks.length).toBeGreaterThan(0)
      expect(rssResult.bookmarks.some(b => b.id === rssBookmark.id)).toBeTruthy()
    }

    {
      const list = await listsService.create(ctx, {
        name: 'Test List',
        type: 'manual',
        icon: '😂',
      })
      await listsService.addToList(ctx, {
        listId: list.id,
        bookmarkId: bookmark1.id,
      })
      const listResult = await bookmarksService.getBookmarks(ctx, {
        listId: list.id,
      })
      expect(listResult.bookmarks.length).toBeGreaterThan(0)
      expect(listResult.bookmarks.some(b => b.id === bookmark1.id)).toBeTruthy()
    }
  })

  it<CustomTestContext>('update tags', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const createdBookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: createdBookmark.id,
      attach: [{ tagName: 'tag1' }, { tagName: 'tag2' }, { tagName: 'tag3' }, { tagName: 'tag4' }],
      detach: [],
    })

    let bookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId: createdBookmark.id,
    })
    expect(bookmark.tags.map(t => t.name).sort()).toEqual(['tag1', 'tag2', 'tag3', 'tag4'])

    const tag1Id = bookmark.tags.filter(t => t.name === 'tag1')[0].id

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [{ tagName: 'tag5' }],
      detach: [{ tagId: tag1Id }, { tagName: 'tag4' }],
    })

    bookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark.id,
    })
    expect(bookmark.tags.map(t => t.name).sort()).toEqual(['tag2', 'tag3', 'tag5'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [{ tagId: tag1Id }, { tagName: 'tag4' }],
      detach: [],
    })
    bookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark.id,
    })
    expect(bookmark.tags.map(t => t.name).sort()).toEqual(['tag1', 'tag2', 'tag3', 'tag4', 'tag5'])

    await expect(async () =>
      bookmarksService.updateTags(ctx, {
        bookmarkId: bookmark.id,
        attach: [{}],
        detach: [],
      }),
    ).rejects.toThrow(/You must provide either a tagId or a tagName/)
    await expect(async () =>
      bookmarksService.updateTags(ctx, {
        bookmarkId: bookmark.id,
        attach: [],
        detach: [{}],
      }),
    ).rejects.toThrow(/You must provide either a tagId or a tagName/)
    await expect(async () =>
      bookmarksService.updateTags(ctx, {
        bookmarkId: bookmark.id,
        attach: [{ tagName: '' }],
        detach: [{}],
      }),
    ).rejects.toThrow(/You must provide either a tagId or a tagName/)
  })

  it<CustomTestContext>('update tags - comprehensive edge cases', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark1 = await bookmarksService.createBookmark(ctx, {
      url: 'https://bookmark1.com',
      type: BookmarkTypes.LINK,
    })
    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      url: 'https://bookmark2.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark1.id,
      attach: [{ tagName: 'existing-tag' }, { tagName: 'shared-tag' }],
      detach: [],
    })

    let b1 = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark1.id,
    })
    expect(b1.tags.map(t => t.name).sort()).toEqual(['existing-tag', 'shared-tag'])

    const existingTagId = b1.tags.find(t => t.name === 'existing-tag')!.id
    const sharedTagId = b1.tags.find(t => t.name === 'shared-tag')!.id

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagId: existingTagId }],
      detach: [],
    })

    let b2 = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark2.id,
    })
    expect(b2.tags.map(t => t.name)).toEqual(['existing-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagName: 'shared-tag' }],
      detach: [],
    })

    b2 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark2.id })
    expect(b2.tags.map(t => t.name).sort()).toEqual(['existing-tag', 'shared-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagId: existingTagId }],
      detach: [],
    })

    b2 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark2.id })
    expect(b2.tags.map(t => t.name).sort()).toEqual(['existing-tag', 'shared-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [],
      detach: [{ tagName: 'non-existent-tag' }],
    })

    b2 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark2.id })
    expect(b2.tags.map(t => t.name).sort()).toEqual(['existing-tag', 'shared-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagName: 'new-tag' }, { tagId: sharedTagId }],
      detach: [{ tagName: 'existing-tag' }],
    })

    b2 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark2.id })
    expect(b2.tags.map(t => t.name).sort()).toEqual(['new-tag', 'shared-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagName: 'new-tag' }],
      detach: [{ tagId: sharedTagId }],
    })

    b2 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark2.id })
    expect(b2.tags.map(t => t.name).sort()).toEqual(['new-tag'])

    b1 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark1.id })
    expect(b1.tags.map(t => t.name).sort()).toEqual(['existing-tag', 'shared-tag'])

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark1.id,
      attach: [{ tagName: 'duplicate-test' }, { tagName: 'duplicate-test' }],
      detach: [],
    })

    b1 = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark1.id })
    const duplicateTagCount = b1.tags.filter(t => t.name === 'duplicate-test').length
    expect(duplicateTagCount).toEqual(1)
  })

  it<CustomTestContext>('update tags no-op does not retrigger indexing or update modifiedAt', async ({
    ctxFor,
    db,
  }) => {
    const ctx = ctxFor(0)
    const triggerSearchReindexMock = getTestQueueMocks().triggerSearchReindex
    triggerSearchReindexMock.mockClear()

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://bookmark.com',
      type: BookmarkTypes.LINK,
    })
    const tag = await tagsService.create(ctx, { name: 'stable-tag' })
    await db.insert(tagsOnBookmarks).values({
      bookmarkId: bookmark.id,
      tagId: tag.id,
      attachedBy: 'human',
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [],
      detach: [{ tagId: tag.id }],
    })

    const [beforeNoopUpdate] = await db
      .select({ modifiedAt: bookmarks.modifiedAt })
      .from(bookmarks)
      .where(eq(bookmarks.id, bookmark.id))
    assert(beforeNoopUpdate?.modifiedAt)

    triggerSearchReindexMock.mockClear()
    await new Promise(resolve => setTimeout(resolve, 10))

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [],
      detach: [{ tagId: tag.id }],
    })

    const [afterNoopUpdate] = await db
      .select({ modifiedAt: bookmarks.modifiedAt })
      .from(bookmarks)
      .where(eq(bookmarks.id, bookmark.id))
    assert(afterNoopUpdate?.modifiedAt)

    expect(triggerSearchReindexMock).not.toHaveBeenCalled()
    expect(afterNoopUpdate.modifiedAt.getTime()).toEqual(beforeNoopUpdate.modifiedAt.getTime())
  })

  it<CustomTestContext>('updateTags with attachedBy field', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://bookmark.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [
        { tagName: 'ai-tag', attachedBy: 'ai' },
        { tagName: 'human-tag', attachedBy: 'human' },
        { tagName: 'default-tag' },
      ],
      detach: [],
    })

    let b = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })
    expect(b.tags.length).toEqual(3)

    const aiTag = b.tags.find(t => t.name === 'ai-tag')
    const humanTag = b.tags.find(t => t.name === 'human-tag')
    const defaultTag = b.tags.find(t => t.name === 'default-tag')

    expect(aiTag?.attachedBy).toEqual('ai')
    expect(humanTag?.attachedBy).toEqual('human')
    expect(defaultTag?.attachedBy).toEqual('human')

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [],
      detach: [{ tagId: aiTag!.id }],
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark.id,
      attach: [{ tagId: aiTag!.id, attachedBy: 'human' }],
      detach: [],
    })

    b = await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })
    const reAttachedTag = b.tags.find(t => t.id === aiTag!.id)
    expect(reAttachedTag?.attachedBy).toEqual('human')

    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      url: 'https://bookmark2.com',
      type: BookmarkTypes.LINK,
    })

    await bookmarksService.updateTags(ctx, {
      bookmarkId: bookmark2.id,
      attach: [{ tagName: 'ai-tag', attachedBy: 'ai' }],
      detach: [],
    })

    const b2 = await bookmarksService.getBookmark(ctx, {
      bookmarkId: bookmark2.id,
    })
    const aiTagOnB2 = b2.tags.find(t => t.name === 'ai-tag')
    expect(aiTagOnB2?.attachedBy).toEqual('ai')
    expect(aiTagOnB2?.id).toEqual(aiTag!.id)
  })

  it<CustomTestContext>('update bookmark text', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const createdBookmark = await bookmarksService.createBookmark(ctx, {
      text: 'HELLO WORLD',
      type: BookmarkTypes.TEXT,
    })

    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: createdBookmark.id,
      text: 'WORLD HELLO',
    })

    const bookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId: createdBookmark.id,
    })
    assert(bookmark.content.type === BookmarkTypes.TEXT)
    expect(bookmark.content.text).toEqual('WORLD HELLO')
  })

  it<CustomTestContext>('privacy', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const user1Bookmark = await bookmarksService.createBookmark(ctx0, {
      type: BookmarkTypes.LINK,
      url: 'https://google.com',
    })
    const user2Bookmark = await bookmarksService.createBookmark(ctx1, {
      type: BookmarkTypes.LINK,
      url: 'https://google.com',
    })

    await expect(async () => bookmarksService.deleteBookmark(ctx0, { bookmarkId: user2Bookmark.id })).rejects.toThrow(
      /Bookmark not found/,
    )
    await expect(async () => bookmarksService.getBookmark(ctx0, { bookmarkId: user2Bookmark.id })).rejects.toThrow(
      /Bookmark not found/,
    )
    await expect(async () => bookmarksService.updateBookmark(ctx0, { bookmarkId: user2Bookmark.id })).rejects.toThrow(
      /Bookmark not found/,
    )
    await expect(async () =>
      bookmarksService.updateTags(ctx0, {
        bookmarkId: user2Bookmark.id,
        attach: [],
        detach: [],
      }),
    ).rejects.toThrow(/Bookmark not found/)

    expect((await bookmarksService.getBookmarks(ctx0, {})).bookmarks.map(b => b.id)).toEqual([user1Bookmark.id])
    expect((await bookmarksService.getBookmarks(ctx1, {})).bookmarks.map(b => b.id)).toEqual([user2Bookmark.id])
  })

  it<CustomTestContext>('bookmark links dedup', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const bookmark1User1 = await bookmarksService.createBookmark(ctx0, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })
    expect(bookmark1User1.alreadyExists).toEqual(false)

    const bookmark1User2 = await bookmarksService.createBookmark(ctx1, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })
    expect(bookmark1User2.alreadyExists).toEqual(false)

    const bookmark2User1 = await bookmarksService.createBookmark(ctx0, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })
    expect(bookmark2User1.alreadyExists).toEqual(true)
    expect(bookmark2User1.id).toEqual(bookmark1User1.id)

    const bookmark2User2 = await bookmarksService.createBookmark(ctx1, {
      url: 'https://google.com',
      type: BookmarkTypes.LINK,
    })
    expect(bookmark2User2.alreadyExists).toEqual(true)
    expect(bookmark2User2.id).toEqual(bookmark1User2.id)

    const bookmark3User1 = await bookmarksService.createBookmark(ctx0, {
      url: 'https://google2.com',
      type: BookmarkTypes.LINK,
    })
    expect(bookmark3User1.alreadyExists).toEqual(false)
  })

  it<CustomTestContext>('re-saving a link restores and refreshes the existing bookmark', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const user = await usersService.whoami(ctx)
    const triggerSearchReindexMock = getTestQueueMocks().triggerSearchReindex
    const triggerWebhookSpy = vi.spyOn(WebhooksService.prototype, 'triggerWebhook').mockResolvedValue()
    const originallySavedAt = new Date('2026-01-01T00:00:00.000Z')
    const resavedAt = new Date('2026-01-02T00:00:00.000Z')

    vi.useFakeTimers()
    try {
      vi.setSystemTime(originallySavedAt)
      const original = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/resave',
        type: BookmarkTypes.LINK,
      })
      await bookmarksService.updateBookmark(ctx, {
        bookmarkId: original.id,
        archived: true,
      })

      const [beforeResave] = await db
        .select({
          dbCreatedAt: bookmarks.dbCreatedAt,
          createdAt: bookmarks.createdAt,
        })
        .from(bookmarks)
        .where(eq(bookmarks.id, original.id))
      assert(beforeResave !== undefined)

      triggerSearchReindexMock.mockClear()
      triggerWebhookSpy.mockClear()
      vi.setSystemTime(resavedAt)

      const duplicate = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/resave',
        type: BookmarkTypes.LINK,
      })

      expect(duplicate).toMatchObject({
        id: original.id,
        alreadyExists: true,
        archived: false,
        createdAt: resavedAt,
        modifiedAt: resavedAt,
      })

      const [afterResave] = await db
        .select({
          dbCreatedAt: bookmarks.dbCreatedAt,
          createdAt: bookmarks.createdAt,
          modifiedAt: bookmarks.modifiedAt,
          archived: bookmarks.archived,
        })
        .from(bookmarks)
        .where(eq(bookmarks.id, original.id))
      assert(afterResave !== undefined)

      expect(afterResave).toMatchObject({
        archived: false,
        createdAt: resavedAt,
        modifiedAt: resavedAt,
      })
      expect(afterResave.dbCreatedAt).toEqual(beforeResave.dbCreatedAt)
      expect(triggerSearchReindexMock).toHaveBeenCalledWith(ctx.env, original.id, {
        groupId: user.id,
      })
      expect(triggerWebhookSpy).toHaveBeenCalledWith(original.id, 'edited', user.id, ctx.env, {
        groupId: user.id,
      })
    } finally {
      triggerWebhookSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it<CustomTestContext>('re-saving a link only overwrites the metadata it was given', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const original = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/resave-metadata',
      type: BookmarkTypes.LINK,
      title: 'Original title',
      note: 'Original note',
      favourited: true,
    })

    const bareResave = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/resave-metadata',
      type: BookmarkTypes.LINK,
    })
    expect(bareResave).toMatchObject({
      id: original.id,
      alreadyExists: true,
      title: 'Original title',
      note: 'Original note',
      favourited: true,
    })

    const resaveWithMetadata = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/resave-metadata',
      type: BookmarkTypes.LINK,
      title: 'New title',
      favourited: false,
    })
    expect(resaveWithMetadata).toMatchObject({
      id: original.id,
      alreadyExists: true,
      title: 'New title',
      note: 'Original note',
      favourited: false,
    })

    const persisted = await bookmarksService.getBookmark(ctx, {
      bookmarkId: original.id,
    })
    expect(persisted).toMatchObject({
      title: 'New title',
      note: 'Original note',
      favourited: false,
    })
  })

  it<CustomTestContext>('re-saving a link from an exempt source stays a no-op', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const triggerWebhookSpy = vi.spyOn(WebhooksService.prototype, 'triggerWebhook').mockResolvedValue()
    const originallySavedAt = new Date('2026-01-01T00:00:00.000Z')
    const resavedAt = new Date('2026-01-02T00:00:00.000Z')

    vi.useFakeTimers()
    try {
      vi.setSystemTime(originallySavedAt)
      const original = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/resave-exempt',
        type: BookmarkTypes.LINK,
        source: 'rss',
      })
      await bookmarksService.updateBookmark(ctx, {
        bookmarkId: original.id,
        archived: true,
      })

      triggerWebhookSpy.mockClear()
      vi.setSystemTime(resavedAt)

      const duplicate = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/resave-exempt',
        type: BookmarkTypes.LINK,
        source: 'rss',
      })
      expect(duplicate).toMatchObject({
        id: original.id,
        alreadyExists: true,
        archived: true,
        createdAt: originallySavedAt,
      })

      const [afterResave] = await db
        .select({
          createdAt: bookmarks.createdAt,
          archived: bookmarks.archived,
        })
        .from(bookmarks)
        .where(eq(bookmarks.id, original.id))
      assert(afterResave !== undefined)
      expect(afterResave).toMatchObject({
        archived: true,
        createdAt: originallySavedAt,
      })
      expect(triggerWebhookSpy).not.toHaveBeenCalled()
    } finally {
      triggerWebhookSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it<CustomTestContext>('pagination', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const user = await usersService.whoami(ctx)
    let now = 100_000

    const bookmarkWithDate = (dateMs: number) => ({
      userId: user.id,
      createdAt: new Date(dateMs),
      type: BookmarkTypes.TEXT,
    })

    const values = [bookmarkWithDate(now)]
    for (let i = 0; i < 10; i++) {
      now -= 1000
      values.push(bookmarkWithDate(now))
    }
    for (let i = 0; i < 10; i++) {
      values.push(bookmarkWithDate(now))
    }
    for (let i = 0; i < 10; i++) {
      now -= 1000
      values.push(bookmarkWithDate(now))
    }

    const inserted: (typeof bookmarks.$inferSelect)[] = []
    for (let i = 0; i < values.length; i += 5) {
      inserted.push(
        ...(await db
          .insert(bookmarks)
          .values(values.slice(i, i + 5))
          .returning()),
      )
    }

    const validateWithLimit = async (limit: number) => {
      const results: string[] = []
      let cursor = undefined
      let i = 0

      do {
        const res = await bookmarksService.getBookmarks(ctx, {
          limit,
          cursor,
          useCursorV2: true,
        })
        results.push(...res.bookmarks.map(b => b.id))
        cursor = res.nextCursor
        i++
      } while (cursor && i < 100)

      expect(results.sort()).toEqual(inserted.map(b => b.id).sort())
    }

    await validateWithLimit(1)
    await validateWithLimit(2)
    await validateWithLimit(3)
    await validateWithLimit(10)
    await validateWithLimit(100)
  })

  it<CustomTestContext>('getBookmark', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const createdBookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })

    const bookmarkWithoutContent = await bookmarksService.getBookmark(ctx, {
      bookmarkId: createdBookmark.id,
      includeContent: false,
    })
    expect(bookmarkWithoutContent.id).toEqual(createdBookmark.id)
    expect(bookmarkWithoutContent.content).toBeDefined()
    expect(bookmarkWithoutContent.content.type).toEqual(BookmarkTypes.LINK)
    assert(bookmarkWithoutContent.content.type === BookmarkTypes.LINK)
    expect(bookmarkWithoutContent.content.url).toEqual('https://example.com')

    const bookmarkWithContent = await bookmarksService.getBookmark(ctx, {
      bookmarkId: createdBookmark.id,
      includeContent: true,
    })
    expect(bookmarkWithContent.id).toEqual(createdBookmark.id)
    expect(bookmarkWithContent.content).toBeDefined()
    expect(bookmarkWithContent.content.type).toEqual(BookmarkTypes.LINK)
    assert(bookmarkWithContent.content.type === BookmarkTypes.LINK)
    expect(bookmarkWithContent.content.url).toEqual('https://example.com')

    await expect(async () => bookmarksService.getBookmark(ctx, { bookmarkId: 'non-existent-id' })).rejects.toThrow(
      /Bookmark not found/,
    )
  })

  it<CustomTestContext>('getBrokenLinks', async ({ ctxFor, db }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const brokenBookmark = await bookmarksService.createBookmark(ctx0, {
      url: 'https://broken-link.com',
      type: BookmarkTypes.LINK,
      title: 'Broken page',
    })
    await db.update(bookmarkLinks).set({ crawlStatus: 'failure' }).where(eq(bookmarkLinks.id, brokenBookmark.id))

    const result = await bookmarksService.getBrokenLinks(ctx0)
    expect(result.bookmarks.length).toBeGreaterThan(0)
    expect(result.bookmarks.some(b => b.id === brokenBookmark.id)).toBeTruthy()
    expect(result.bookmarks[0].url).toEqual('https://broken-link.com')
    expect(result.bookmarks[0].isCrawlingFailure).toBeTruthy()
    expect(result.bookmarks[0].title).toBe('Broken page')
    expect(result.bookmarks[0].isCrawling).toBe(false)
    expect((await bookmarksService.getBrokenLinks(ctx1)).bookmarks).toEqual([])
    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: 'failure', crawlStatusCode: 403 })
      .where(eq(bookmarkLinks.id, brokenBookmark.id))
    const longAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    await db.update(bookmarks).set({ modifiedAt: longAgo }).where(eq(bookmarks.id, brokenBookmark.id))
    await bookmarksService.recrawlBookmark(ctx0, {
      bookmarkId: brokenBookmark.id,
    })
    const recrawled = await bookmarksService.getBookmark(ctx0, {
      bookmarkId: brokenBookmark.id,
    })
    expect(recrawled.modifiedAt!.getTime()).toBeGreaterThan(longAgo.getTime())
    expect((await bookmarksService.getBrokenLinks(ctx0)).bookmarks[0]).toMatchObject({
      isCrawling: true,
      isCrawlingFailure: false,
      statusCode: 403,
    })

    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: 'success', crawlStatusCode: 200 })
      .where(eq(bookmarkLinks.id, brokenBookmark.id))
    const emptyResult = await bookmarksService.getBrokenLinks(ctx0)
    expect(emptyResult.bookmarks.length).toEqual(0)
  })

  describe('summarizeBookmark', () => {
    const inferFromText = vi.fn<InferenceClient['inferFromText']>()
    let buildSpy: MockInstance<typeof InferenceClientFactory.build>

    beforeEach(() => {
      inferFromText.mockReset()
      buildSpy = vi.spyOn(InferenceClientFactory, 'build').mockReturnValue({
        inferFromText,
        inferFromImage: vi.fn(),
        generateEmbeddingFromText: vi.fn(),
      })
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    async function createBookmarkWithFailedSummary({ ctxFor, db }: CustomTestContext) {
      const ctx = ctxFor(0)
      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/article',
        type: BookmarkTypes.LINK,
      })
      await db
        .update(bookmarkLinks)
        .set({ htmlContent: '<p>Article content to summarize.</p>' })
        .where(eq(bookmarkLinks.id, bookmark.id))
      await db
        .update(bookmarks)
        .set({ summary: 'Previous summary', summarizationStatus: 'failure' })
        .where(eq(bookmarks.id, bookmark.id))
      return bookmark
    }

    it<CustomTestContext>('marks a previously failed summary as successful', async context => {
      const ctx = context.ctxFor(0)
      const bookmark = await createBookmarkWithFailedSummary(context)
      inferFromText.mockResolvedValue({
        response: 'New summary',
        totalTokens: 12,
      })

      await expect(bookmarksService.summarizeBookmark(ctx, { bookmarkId: bookmark.id })).resolves.toEqual({
        bookmarkId: bookmark.id,
        summary: 'New summary',
      })

      expect(inferFromText).toHaveBeenCalledOnce()
      expect(await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })).toMatchObject({
        summary: 'New summary',
        summarizationStatus: 'success',
      })
    })

    it<CustomTestContext>('preserves the previous summary and status when inference fails', async context => {
      const ctx = context.ctxFor(0)
      const bookmark = await createBookmarkWithFailedSummary(context)
      inferFromText.mockRejectedValue(new Error('Inference unavailable'))

      await expect(bookmarksService.summarizeBookmark(ctx, { bookmarkId: bookmark.id })).rejects.toThrow(
        'Inference unavailable',
      )

      expect(await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })).toMatchObject({
        summary: 'Previous summary',
        summarizationStatus: 'failure',
      })
    })

    it<CustomTestContext>('preserves the previous summary and status when inference returns no summary', async context => {
      const ctx = context.ctxFor(0)
      const bookmark = await createBookmarkWithFailedSummary(context)
      inferFromText.mockResolvedValue({ response: '', totalTokens: 0 })

      await expect(bookmarksService.summarizeBookmark(ctx, { bookmarkId: bookmark.id })).rejects.toMatchObject({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Failed to summarize bookmark',
      })

      expect(await bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })).toMatchObject({
        summary: 'Previous summary',
        summarizationStatus: 'failure',
      })
    })

    it<CustomTestContext>("rejects another user's bookmark without invoking inference", async context => {
      const bookmark = await createBookmarkWithFailedSummary(context)
      buildSpy.mockClear()

      await expect(
        bookmarksService.summarizeBookmark(context.ctxFor(1), {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })

      expect(buildSpy).not.toHaveBeenCalled()
      expect(inferFromText).not.toHaveBeenCalled()
      expect(
        await bookmarksService.getBookmark(context.ctxFor(0), {
          bookmarkId: bookmark.id,
        }),
      ).toMatchObject({
        summary: 'Previous summary',
        summarizationStatus: 'failure',
      })
    })

    it<CustomTestContext>('summarizes a text bookmark', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      inferFromText.mockResolvedValue({
        response: 'A note summary',
        totalTokens: 10,
      })

      const created = await bookmarksService.createBookmark(ctx, {
        type: BookmarkTypes.TEXT,
        text: 'A note that is worth summarizing',
      })

      const result = await bookmarksService.summarizeBookmark(ctx, {
        bookmarkId: created.id,
      })

      expect(result.summary).toBe('A note summary')
      const [prompt, options] = inferFromText.mock.calls[0]
      expect(prompt).toContain('A note that is worth summarizing')
      expect(options).toMatchObject({
        schema: null,
        cacheKey: `litekeep:summary:${ctx.user.id}`,
      })
      expect(options.systemPrompt).toBeTruthy()
      expect(options.systemPrompt).not.toContain('A note that is worth summarizing')
    })

    it<CustomTestContext>('summarizes an asset bookmark with extracted content', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      inferFromText.mockResolvedValue({
        response: 'A pdf summary',
        totalTokens: 10,
      })

      const userId = (await usersService.whoami(ctx)).id
      const [created] = await db.insert(bookmarks).values({ userId, type: BookmarkTypes.ASSET }).returning()
      await db.insert(bookmarkAssets).values({
        id: created.id,
        assetId: 'test-asset-id',
        assetType: 'pdf',
        fileName: 'paper.pdf',
        content: 'The extracted pdf text',
      })

      const result = await bookmarksService.summarizeBookmark(ctx, {
        bookmarkId: created.id,
      })

      expect(result.summary).toBe('A pdf summary')
      const [prompt] = inferFromText.mock.calls[0]
      expect(prompt).toContain('The extracted pdf text')
    })

    it<CustomTestContext>("fails with a clear error when there's nothing to summarize yet", async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const userId = (await usersService.whoami(ctx)).id
      const [created] = await db.insert(bookmarks).values({ userId, type: BookmarkTypes.ASSET }).returning()
      await db.insert(bookmarkAssets).values({
        id: created.id,
        assetId: 'test-asset-id-2',
        assetType: 'pdf',
        fileName: 'not-yet-processed.pdf',
      })

      await expect(
        bookmarksService.summarizeBookmark(ctx, {
          bookmarkId: created.id,
        }),
      ).rejects.toThrow('Nothing to summarize for this bookmark')
      expect(inferFromText).not.toHaveBeenCalled()
    })
  })

  describe('preserveVideo', () => {
    it<CustomTestContext>('is rejected when on-demand video downloads are disabled', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      ctx.env = { ...ctx.env, CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND: 'false' }
      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://youtube.com/watch?v=abc',
        type: BookmarkTypes.LINK,
      })
      const enqueueMock = getTestQueueMocks().VideoWorkerQueue.enqueue
      enqueueMock.mockClear()

      await expect(bookmarksService.preserveVideo(ctx, { bookmarkId: bookmark.id })).rejects.toThrow(/disabled/)
      expect(enqueueMock).not.toHaveBeenCalled()
    })

    it<CustomTestContext>('enqueues an on-demand video download for links', async ({ ctxFor }) => {
      const ctx0 = ctxFor(0)
      const ctx1 = ctxFor(1)
      ctx0.env = { ...ctx0.env, CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND: 'true' }
      ctx1.env = { ...ctx1.env, CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND: 'true' }
      const bookmark = await bookmarksService.createBookmark(ctx0, {
        url: 'https://youtube.com/watch?v=abc',
        type: BookmarkTypes.LINK,
      })
      const textBookmark = await bookmarksService.createBookmark(ctx0, {
        text: 'hello',
        type: BookmarkTypes.TEXT,
      })
      const enqueueMock = getTestQueueMocks().VideoWorkerQueue.enqueue
      enqueueMock.mockClear()

      await bookmarksService.preserveVideo(ctx0, { bookmarkId: bookmark.id })
      expect(enqueueMock).toHaveBeenCalledWith(
        ctx0.env,
        {
          bookmarkId: bookmark.id,
          url: 'https://youtube.com/watch?v=abc',
          onDemand: true,
        },
        expect.objectContaining({ groupId: ctx0.user.id }),
      )

      await expect(bookmarksService.preserveVideo(ctx0, { bookmarkId: textBookmark.id })).rejects.toThrow(
        /link bookmarks/,
      )

      await expect(bookmarksService.preserveVideo(ctx1, { bookmarkId: bookmark.id })).rejects.toThrow()
      expect(enqueueMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('bookmark Quotas', () => {
    it<CustomTestContext>('create bookmark with no quota (unlimited)', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const bookmark1 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example1.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark1.alreadyExists).toEqual(false)

      const bookmark2 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example2.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark2.alreadyExists).toEqual(false)

      const bookmark3 = await bookmarksService.createBookmark(ctx, {
        text: 'Test text bookmark',
        type: BookmarkTypes.TEXT,
      })
      expect(bookmark3.alreadyExists).toEqual(false)
    })

    it<CustomTestContext>('create bookmark with quota limit', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const user = await usersService.whoami(ctx)

      await db.update(users).set({ bookmarkQuota: 2 }).where(eq(users.id, user.id))

      const bookmark1 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example1.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark1.alreadyExists).toEqual(false)

      const bookmark2 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example2.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark2.alreadyExists).toEqual(false)

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          url: 'https://example3.com',
          type: BookmarkTypes.LINK,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(2\/2\)/)
    })

    it<CustomTestContext>('create bookmark with quota limit - different types', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const user = await usersService.whoami(ctx)

      await db.update(users).set({ bookmarkQuota: 2 }).where(eq(users.id, user.id))

      await bookmarksService.createBookmark(ctx, {
        url: 'https://example1.com',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.createBookmark(ctx, {
        text: 'Test text content',
        type: BookmarkTypes.TEXT,
      })

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          text: 'Another text bookmark',
          type: BookmarkTypes.TEXT,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(2\/2\)/)
    })

    it<CustomTestContext>('quota enforcement after deletion', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const user = await usersService.whoami(ctx)

      await db.update(users).set({ bookmarkQuota: 1 }).where(eq(users.id, user.id))

      const bookmark1 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example1.com',
        type: BookmarkTypes.LINK,
      })

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          url: 'https://example2.com',
          type: BookmarkTypes.LINK,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(1\/1\)/)

      await bookmarksService.deleteBookmark(ctx, { bookmarkId: bookmark1.id })

      const bookmark2 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example2.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark2.alreadyExists).toEqual(false)
    })

    it<CustomTestContext>('quota isolation between users', async ({ ctxFor, db }) => {
      const ctx0 = ctxFor(0)
      const ctx1 = ctxFor(1)
      const user1 = await usersService.whoami(ctx0)

      await db.update(users).set({ bookmarkQuota: 1 }).where(eq(users.id, user1.id))

      await bookmarksService.createBookmark(ctx0, {
        url: 'https://user1-example.com',
        type: BookmarkTypes.LINK,
      })

      await expect(async () =>
        bookmarksService.createBookmark(ctx0, {
          url: 'https://user1-example2.com',
          type: BookmarkTypes.LINK,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(1\/1\)/)

      await bookmarksService.createBookmark(ctx1, {
        url: 'https://user2-example1.com',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.createBookmark(ctx1, {
        url: 'https://user2-example2.com',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.createBookmark(ctx1, {
        text: 'User2 text bookmark',
        type: BookmarkTypes.TEXT,
      })
    })

    it<CustomTestContext>('quota with zero limit', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const user = await usersService.whoami(ctx)

      await db.update(users).set({ bookmarkQuota: 0 }).where(eq(users.id, user.id))

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          url: 'https://example.com',
          type: BookmarkTypes.LINK,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(0\/0\)/)

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          text: 'Test text',
          type: BookmarkTypes.TEXT,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(0\/0\)/)
    })

    it<CustomTestContext>('quota does not affect duplicate link detection', async ({ ctxFor, db }) => {
      const ctx = ctxFor(0)
      const user = await usersService.whoami(ctx)

      await db.update(users).set({ bookmarkQuota: 1 }).where(eq(users.id, user.id))

      const bookmark1 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark1.alreadyExists).toEqual(false)

      const bookmark2 = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com',
        type: BookmarkTypes.LINK,
      })
      expect(bookmark2.alreadyExists).toEqual(true)
      expect(bookmark2.id).toEqual(bookmark1.id)

      await expect(async () =>
        bookmarksService.createBookmark(ctx, {
          url: 'https://different-example.com',
          type: BookmarkTypes.LINK,
        }),
      ).rejects.toThrow(/Bookmark quota exceeded \(1\/1\)/)
    })
  })

  describe('reading Progress', () => {
    it<CustomTestContext>('saves and retrieves reading progress', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/article',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateReadingProgress(ctx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 1500,
        readingProgressAnchor: 'This is the anchor text for verification',
      })

      const progress = await bookmarksService.getReadingProgress(ctx, {
        bookmarkId: bookmark.id,
      })
      expect(progress.readingProgressOffset).toBe(1500)
      expect(progress.readingProgressAnchor).toBe('This is the anchor text for verification')
    })

    it<CustomTestContext>('updates existing progress (upsert behavior)', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/article',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateReadingProgress(ctx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 500,
        readingProgressAnchor: 'First anchor',
      })

      await bookmarksService.updateReadingProgress(ctx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 2000,
        readingProgressAnchor: 'Updated anchor',
      })

      const progress = await bookmarksService.getReadingProgress(ctx, {
        bookmarkId: bookmark.id,
      })
      expect(progress.readingProgressOffset).toBe(2000)
      expect(progress.readingProgressAnchor).toBe('Updated anchor')
    })

    it<CustomTestContext>('two users have independent progress on same bookmark', async ({ ctxFor }) => {
      const ctx1 = ctxFor(0)
      const ctx2 = ctxFor(1)

      const bookmark = await bookmarksService.createBookmark(ctx1, {
        url: 'https://example.com/shared-article',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateReadingProgress(ctx1, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 1000,
        readingProgressAnchor: 'User 1 anchor',
      })

      const bookmark2 = await bookmarksService.createBookmark(ctx2, {
        url: 'https://example.com/shared-article',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateReadingProgress(ctx2, {
        bookmarkId: bookmark2.id,
        readingProgressOffset: 3000,
        readingProgressAnchor: 'User 2 anchor',
      })

      const progress1 = await bookmarksService.getReadingProgress(ctx1, {
        bookmarkId: bookmark.id,
      })
      const progress2 = await bookmarksService.getReadingProgress(ctx2, {
        bookmarkId: bookmark2.id,
      })

      expect(progress1.readingProgressOffset).toBe(1000)
      expect(progress1.readingProgressAnchor).toBe('User 1 anchor')
      expect(progress2.readingProgressOffset).toBe(3000)
      expect(progress2.readingProgressAnchor).toBe('User 2 anchor')
    })

    it<CustomTestContext>('rejects reading progress on TEXT bookmark', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const bookmark = await bookmarksService.createBookmark(ctx, {
        text: 'Some text content',
        type: BookmarkTypes.TEXT,
      })

      await expect(async () =>
        bookmarksService.updateReadingProgress(ctx, {
          bookmarkId: bookmark.id,
          readingProgressOffset: 100,
        }),
      ).rejects.toThrow(/Reading progress can only be saved for link bookmarks/)
    })

    it<CustomTestContext>('reading progress is deleted when bookmark is deleted', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/to-delete',
        type: BookmarkTypes.LINK,
      })

      await bookmarksService.updateReadingProgress(ctx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 500,
        readingProgressAnchor: 'Will be deleted',
      })

      const progress = await bookmarksService.getReadingProgress(ctx, {
        bookmarkId: bookmark.id,
      })
      expect(progress.readingProgressOffset).toBe(500)

      await bookmarksService.deleteBookmark(ctx, { bookmarkId: bookmark.id })

      await expect(async () => bookmarksService.getBookmark(ctx, { bookmarkId: bookmark.id })).rejects.toThrow(
        /Bookmark not found/,
      )
    })

    it<CustomTestContext>('collaborator can save reading progress on shared bookmark', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        url: 'https://example.com/shared-article',
        type: BookmarkTypes.LINK,
      })

      const list = await listsService.create(ownerCtx, {
        name: 'Shared Reading List',
        icon: '📚',
        type: 'manual',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorUser.email!,
        role: 'viewer',
      })
      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      await bookmarksService.updateReadingProgress(collaboratorCtx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 2500,
        readingProgressAnchor: "Collaborator's position",
      })

      const collaboratorProgress = await bookmarksService.getReadingProgress(collaboratorCtx, {
        bookmarkId: bookmark.id,
      })
      expect(collaboratorProgress.readingProgressOffset).toBe(2500)
      expect(collaboratorProgress.readingProgressAnchor).toBe("Collaborator's position")

      const ownerProgress = await bookmarksService.getReadingProgress(ownerCtx, {
        bookmarkId: bookmark.id,
      })
      expect(ownerProgress.readingProgressOffset).toBeNull()
    })

    it<CustomTestContext>('user without shared access cannot save reading progress', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const unauthorizedCtx = ctxFor(1)

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        url: 'https://example.com/private-article',
        type: BookmarkTypes.LINK,
      })

      await expect(async () =>
        bookmarksService.updateReadingProgress(unauthorizedCtx, {
          bookmarkId: bookmark.id,
          readingProgressOffset: 1000,
        }),
      ).rejects.toThrow(/Bookmark not found/)
    })

    it<CustomTestContext>('owner and collaborator have independent reading progress on same bookmark', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        url: 'https://example.com/shared-reading',
        type: BookmarkTypes.LINK,
      })

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorUser.email!,
        role: 'viewer',
      })
      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      await bookmarksService.updateReadingProgress(ownerCtx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 1000,
        readingProgressAnchor: 'Owner position',
      })

      await bookmarksService.updateReadingProgress(collaboratorCtx, {
        bookmarkId: bookmark.id,
        readingProgressOffset: 5000,
        readingProgressAnchor: 'Collaborator position',
      })

      const ownerProgress = await bookmarksService.getReadingProgress(ownerCtx, {
        bookmarkId: bookmark.id,
      })
      const collaboratorProgress = await bookmarksService.getReadingProgress(collaboratorCtx, {
        bookmarkId: bookmark.id,
      })

      expect(ownerProgress.readingProgressOffset).toBe(1000)
      expect(ownerProgress.readingProgressAnchor).toBe('Owner position')
      expect(collaboratorProgress.readingProgressOffset).toBe(5000)
      expect(collaboratorProgress.readingProgressAnchor).toBe('Collaborator position')
    })
  })

  describe('checkUrl', () => {
    it<CustomTestContext>('returns null for non-existent URL', async ({ ctxFor }) => {
      const result = await bookmarksService.checkUrl(ctxFor(0), {
        url: 'https://nonexistent.example.com',
      })
      expect(result.bookmarkId).toBeNull()
    })

    it<CustomTestContext>('returns bookmark id for exact URL match', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/page',
        type: BookmarkTypes.LINK,
      })

      const result = await bookmarksService.checkUrl(ctx, {
        url: 'https://example.com/page',
      })
      expect(result.bookmarkId).toEqual(bookmark.id)
    })

    it<CustomTestContext>('matches URL ignoring trailing slash', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/page/',
        type: BookmarkTypes.LINK,
      })

      const result = await bookmarksService.checkUrl(ctx, {
        url: 'https://example.com/page',
      })
      expect(result.bookmarkId).toEqual(bookmark.id)
    })

    it<CustomTestContext>('matches URL ignoring hash fragment', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const bookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/page',
        type: BookmarkTypes.LINK,
      })

      const result = await bookmarksService.checkUrl(ctx, {
        url: 'https://example.com/page#section',
      })
      expect(result.bookmarkId).toEqual(bookmark.id)
    })

    it<CustomTestContext>('does not match different URLs on same domain', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/page-one',
        type: BookmarkTypes.LINK,
      })

      const result = await bookmarksService.checkUrl(ctx, {
        url: 'https://example.com/page-two',
      })
      expect(result.bookmarkId).toBeNull()
    })

    it<CustomTestContext>('does not return bookmarks from other users', async ({ ctxFor }) => {
      await bookmarksService.createBookmark(ctxFor(0), {
        url: 'https://example.com/private',
        type: BookmarkTypes.LINK,
      })

      const result = await bookmarksService.checkUrl(ctxFor(1), {
        url: 'https://example.com/private',
      })
      expect(result.bookmarkId).toBeNull()
    })
  })
})
