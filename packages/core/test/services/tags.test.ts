import type { CustomTestContext } from '../test-utils'
import { bookmarkTags, tagsOnBookmarks } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { bookmarksService, tagsService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('tags Service', () => {
  it<CustomTestContext>('get tag', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const createdTag = await tagsService.create(ctx, { name: 'testTag' })

    const res = await tagsService.get(ctx, { tagId: createdTag.id })
    expect(res.id).toEqual(createdTag.id)
    expect(res.name).toEqual('testTag')
    expect(res.numBookmarks).toBeGreaterThanOrEqual(0)
  })

  it<CustomTestContext>('get tag returns bookmark stats', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const firstBookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/first',
      type: BookmarkTypes.LINK,
    })
    const secondBookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/second',
      type: BookmarkTypes.LINK,
    })

    const firstAttachment = await bookmarksService.updateTags(ctx, {
      bookmarkId: firstBookmark.id,
      attach: [{ tagName: 'stats-tag' }],
      detach: [],
    })

    const tagId = firstAttachment.attached[0]

    await bookmarksService.updateTags(ctx, {
      bookmarkId: secondBookmark.id,
      attach: [{ tagId }],
      detach: [],
    })

    const stats = await tagsService.get(ctx, { tagId })

    expect(stats.numBookmarks).toBe(2)
    expect(stats.numBookmarksByAttachedType.human).toBe(2)
    expect(stats.numBookmarksByAttachedType.ai).toBe(0)
  })

  it<CustomTestContext>('get tag - not found', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    await expect(async () => tagsService.get(ctx, { tagId: 'nonExistentId' })).rejects.toThrow(/Tag not found/)
  })

  it<CustomTestContext>('delete tag', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const createdTag = await tagsService.create(ctx, { name: 'testTag' })

    await tagsService.delete(ctx, { tagId: createdTag.id })

    const res = await db.query.bookmarkTags.findFirst({
      where: eq(bookmarkTags.id, createdTag.id),
    })
    expect(res).toBeUndefined()
  })

  it<CustomTestContext>('delete tag - unauthorized', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const createdTag = await tagsService.create(ctx0, { name: 'testTag' })

    const ctx1 = ctxFor(1)
    await expect(async () => tagsService.delete(ctx1, { tagId: createdTag.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )
  })

  it<CustomTestContext>('delete unused tags', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    await tagsService.create(ctx, { name: 'unusedTag' })

    const res = await tagsService.deleteUnused(ctx)
    expect(res.deletedTags).toBeGreaterThanOrEqual(1)
  })

  it<CustomTestContext>('update tag', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const createdTag = await tagsService.create(ctx, { name: 'oldName' })

    const updatedTag = await tagsService.update(ctx, {
      tagId: createdTag.id,
      name: 'newName',
    })
    expect(updatedTag.name).toEqual('newName')
  })

  it<CustomTestContext>('update tag - conflict', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    await tagsService.create(ctx, { name: 'existingName' })
    const createdTag = await tagsService.create(ctx, { name: 'anotherName' })

    await expect(async () => tagsService.update(ctx, { tagId: createdTag.id, name: 'existingName' })).rejects.toThrow(
      /Tag name already exists/,
    )
  })

  it<CustomTestContext>('merge tags', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const tag1 = await tagsService.create(ctx, { name: 'tag1' })
    const tag2 = await tagsService.create(ctx, { name: 'tag2' })

    const createdBookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    await bookmarksService.updateTags(ctx, {
      bookmarkId: createdBookmark.id,
      attach: [{ tagName: 'tag2' }],
      detach: [],
    })

    const result = await tagsService.merge(ctx, {
      intoTagId: tag1.id,
      fromTagIds: [tag2.id],
    })
    expect(result.mergedIntoTagId).toEqual(tag1.id)
    expect(result.deletedTags).toContain(tag2.id)

    const updatedBookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId: createdBookmark.id,
      includeContent: false,
    })
    const tagNames = updatedBookmark.tags.map(tag => tag.name)
    expect(tagNames).toContain('tag1')
    expect(tagNames).not.toContain('tag2')
  })

  it<CustomTestContext>('merge tags - invalid input', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    await expect(async () => tagsService.merge(ctx, { intoTagId: 'tag1', fromTagIds: ['tag1'] })).rejects.toThrow(
      /Cannot merge tag into itself/,
    )
  })

  describe('list tags', () => {
    it<CustomTestContext>('basic list', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      await tagsService.create(ctx, { name: 'tag1' })
      await tagsService.create(ctx, { name: 'tag2' })

      const res = await tagsService.list(ctx, {})
      expect(res.tags.length).toBeGreaterThanOrEqual(2)
      expect(res.tags.some(tag => tag.name === 'tag1')).toBeTruthy()
      expect(res.tags.some(tag => tag.name === 'tag2')).toBeTruthy()
    })

    it<CustomTestContext>('includes bookmark stats', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const firstBookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/list-first',
        type: BookmarkTypes.LINK,
      })
      const secondBookmark = await bookmarksService.createBookmark(ctx, {
        url: 'https://example.com/list-second',
        type: BookmarkTypes.LINK,
      })

      const firstAttachment = await bookmarksService.updateTags(ctx, {
        bookmarkId: firstBookmark.id,
        attach: [{ tagName: 'list-stats-tag' }],
        detach: [],
      })

      const tagId = firstAttachment.attached[0]

      await bookmarksService.updateTags(ctx, {
        bookmarkId: secondBookmark.id,
        attach: [{ tagId }],
        detach: [],
      })

      const list = await tagsService.list(ctx, {})
      const tagStats = list.tags.find(tag => tag.id === tagId)

      expect(tagStats).toBeDefined()
      expect(tagStats!.numBookmarks).toBe(2)
      expect(tagStats!.numBookmarksByAttachedType.human).toBe(2)
      expect(tagStats!.numBookmarksByAttachedType.ai).toBe(0)
    })

    it<CustomTestContext>('privacy', async ({ ctxFor }) => {
      await tagsService.create(ctxFor(0), { name: 'user1Tag' })

      const resUser2 = await tagsService.list(ctxFor(1), {})
      expect(resUser2.tags.some(tag => tag.name === 'user1Tag')).toBeFalsy()
    })

    it<CustomTestContext>('search by name', async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      await tagsService.create(ctx, { name: 'alpha' })
      await tagsService.create(ctx, { name: 'beta' })
      await tagsService.create(ctx, { name: 'alph2' })

      {
        const res = await tagsService.list(ctx, { nameContains: 'al' })
        expect(res.tags.length).toBe(2)
        expect(res.tags.some(tag => tag.name === 'alpha')).toBeTruthy()
        expect(res.tags.some(tag => tag.name === 'beta')).not.toBeTruthy()
        expect(res.tags.some(tag => tag.name === 'alph2')).toBeTruthy()
      }

      {
        const res = await tagsService.list(ctx, { nameContains: 'beta' })
        expect(res.tags.length).toBe(1)
        expect(res.tags.some(tag => tag.name === 'beta')).toBeTruthy()
      }

      {
        const res = await tagsService.list(ctx, {})
        expect(res.tags.length).toBe(3)
      }
    })

    describe('pagination', () => {
      it<CustomTestContext>('basic limit and cursor', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        await tagsService.create(ctx, { name: 'tag1' })
        await tagsService.create(ctx, { name: 'tag2' })
        await tagsService.create(ctx, { name: 'tag3' })
        await tagsService.create(ctx, { name: 'tag4' })
        await tagsService.create(ctx, { name: 'tag5' })

        const firstPage = await tagsService.list(ctx, {
          limit: 2,
          cursor: { page: 0 },
        })
        expect(firstPage.tags.length).toBe(2)
        expect(firstPage.nextCursor).not.toBeNull()

        const secondPage = await tagsService.list(ctx, {
          limit: 2,
          cursor: firstPage.nextCursor!,
        })
        expect(secondPage.tags.length).toBe(2)
        expect(secondPage.nextCursor).not.toBeNull()

        const thirdPage = await tagsService.list(ctx, {
          limit: 2,
          cursor: { page: 2 },
        })
        expect(thirdPage.tags.length).toBe(1)
        expect(thirdPage.nextCursor).toBeNull()
      })

      it<CustomTestContext>('no limit returns all tags', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        await tagsService.create(ctx, { name: 'tag1' })
        await tagsService.create(ctx, { name: 'tag2' })
        await tagsService.create(ctx, { name: 'tag3' })

        const res = await tagsService.list(ctx, {})
        expect(res.tags.length).toBe(3)
        expect(res.nextCursor).toBeNull()
      })

      it<CustomTestContext>('empty page', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        await tagsService.create(ctx, { name: 'tag1' })

        const emptyPage = await tagsService.list(ctx, {
          limit: 2,
          cursor: { page: 5 },
        })
        expect(emptyPage.tags.length).toBe(0)
        expect(emptyPage.nextCursor).toBeNull()
      })

      it<CustomTestContext>('edge cases', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const emptyResult = await tagsService.list(ctx, {
          limit: 10,
          cursor: { page: 0 },
        })
        expect(emptyResult.tags.length).toBe(0)
        expect(emptyResult.nextCursor).toBeNull()

        await tagsService.create(ctx, { name: 'tag1' })
        await tagsService.create(ctx, { name: 'tag2' })

        const exactPage = await tagsService.list(ctx, {
          limit: 2,
          cursor: { page: 0 },
        })
        expect(exactPage.tags.length).toBe(2)
        expect(exactPage.nextCursor).toBeNull()

        const oversizedLimit = await tagsService.list(ctx, {
          limit: 100,
          cursor: { page: 0 },
        })
        expect(oversizedLimit.tags.length).toBe(2)
        expect(oversizedLimit.nextCursor).toBeNull()
      })
    })

    describe('attachedBy filtering', () => {
      it<CustomTestContext>('human tags', async ({ ctxFor, db }) => {
        const ctx = ctxFor(0)

        const bookmark = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/human',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark.id,
          attach: [{ tagName: 'human-tag' }],
          detach: [],
        })

        await tagsService.create(ctx, { name: 'unused-tag' })

        const aiTag = await tagsService.create(ctx, { name: 'ai-tag' })
        await db.insert(tagsOnBookmarks).values([
          {
            bookmarkId: bookmark.id,
            tagId: aiTag.id,
            attachedBy: 'ai',
          },
        ])

        const humanTags = await tagsService.list(ctx, { attachedBy: 'human' })
        expect(humanTags.tags.length).toBe(1)
        expect(humanTags.tags[0].name).toBe('human-tag')
      })

      it<CustomTestContext>('none (unused tags)', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/used',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark.id,
          attach: [{ tagName: 'used-tag' }],
          detach: [],
        })

        await tagsService.create(ctx, { name: 'unused-tag-1' })
        await tagsService.create(ctx, { name: 'unused-tag-2' })

        const unusedTags = await tagsService.list(ctx, { attachedBy: 'none' })
        expect(unusedTags.tags.length).toBe(2)

        const tagNames = unusedTags.tags.map(tag => tag.name)
        expect(tagNames).toContain('unused-tag-1')
        expect(tagNames).toContain('unused-tag-2')
        expect(tagNames).not.toContain('used-tag')
      })

      it<CustomTestContext>('ai tags', async ({ ctxFor, db }) => {
        const ctx = ctxFor(0)

        const tag1 = await tagsService.create(ctx, { name: 'ai-tag' })
        const tag2 = await tagsService.create(ctx, { name: 'human-tag' })

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/z',
          type: BookmarkTypes.LINK,
        })

        await db.insert(tagsOnBookmarks).values([
          {
            bookmarkId: bookmark1.id,
            tagId: tag1.id,
            attachedBy: 'ai',
          },
          {
            bookmarkId: bookmark1.id,
            tagId: tag2.id,
            attachedBy: 'human',
          },
        ])

        const aiTags = await tagsService.list(ctx, { attachedBy: 'ai' })
        expect(aiTags.tags.length).toBe(1)
        expect(aiTags.tags[0].name).toBe('ai-tag')
      })
    })

    describe('sortBy', () => {
      it<CustomTestContext>('name sorting', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/z',
          type: BookmarkTypes.LINK,
        })
        const bookmark2 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/a',
          type: BookmarkTypes.LINK,
        })
        const bookmark3 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/m',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'zebra' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark2.id,
          attach: [{ tagName: 'apple' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark3.id,
          attach: [{ tagName: 'apple' }, { tagName: 'middle' }],
          detach: [],
        })

        const nameSort = await tagsService.list(ctx, { sortBy: 'name' })
        expect(nameSort.tags.length).toBe(3)
        expect(nameSort.tags[0].name).toBe('apple')
        expect(nameSort.tags[1].name).toBe('middle')
        expect(nameSort.tags[2].name).toBe('zebra')
      })

      it<CustomTestContext>('usage sorting (default)', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/usage1',
          type: BookmarkTypes.LINK,
        })
        const bookmark2 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/usage2',
          type: BookmarkTypes.LINK,
        })
        const bookmark3 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/usage3',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'high-use' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark2.id,
          attach: [{ tagName: 'high-use' }, { tagName: 'medium-use' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark3.id,
          attach: [{ tagName: 'high-use' }, { tagName: 'medium-use' }, { tagName: 'single-use' }],
          detach: [],
        })

        const defaultSort = await tagsService.list(ctx, {})
        expect(defaultSort.tags.length).toBe(3)
        expect(defaultSort.tags[0].name).toBe('high-use')
        expect(defaultSort.tags[0].numBookmarks).toBe(3)
        expect(defaultSort.tags[1].name).toBe('medium-use')
        expect(defaultSort.tags[1].numBookmarks).toBe(2)
        expect(defaultSort.tags[2].name).toBe('single-use')
        expect(defaultSort.tags[2].numBookmarks).toBe(1)

        const usageSort = await tagsService.list(ctx, { sortBy: 'usage' })
        expect(usageSort.tags[0].name).toBe('high-use')
        expect(usageSort.tags[1].name).toBe('medium-use')
        expect(usageSort.tags[2].name).toBe('single-use')
      })

      it<CustomTestContext>('relevance sorting', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/rel1',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [
            { tagName: 'java' },
            { tagName: 'javascript' },
            { tagName: 'java-script' },
            { tagName: 'advanced-java' },
          ],
          detach: [],
        })

        const relevanceSort = await tagsService.list(ctx, {
          nameContains: 'java',
          sortBy: 'relevance',
        })

        expect(relevanceSort.tags.length).toBe(4)
        expect(relevanceSort.tags[0].name).toBe('java')
        expect(relevanceSort.tags[1].name).toBe('javascript')
        expect(relevanceSort.tags[2].name).toBe('java-script')
        expect(relevanceSort.tags[3].name).toBe('advanced-java')
      })

      it<CustomTestContext>('relevance sorting case insensitive', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/case',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'React' }, { tagName: 'ReactJS' }, { tagName: 'my-react' }],
          detach: [],
        })

        const relevanceSort = await tagsService.list(ctx, {
          nameContains: 'react',
          sortBy: 'relevance',
        })

        expect(relevanceSort.tags.length).toBe(3)
        expect(relevanceSort.tags[0].name).toBe('React')
        expect(relevanceSort.tags[1].name).toBe('ReactJS')
        expect(relevanceSort.tags[2].name).toBe('my-react')
      })

      it<CustomTestContext>('relevance sorting without search term is prevented by validation', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        await expect(async () => tagsService.list(ctx, { sortBy: 'relevance' })).rejects.toThrow(
          /Relevance sorting requires a nameContains filter/,
        )
      })
    })

    describe('combination filtering', () => {
      it<CustomTestContext>('nameContains with attachedBy', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/combo1',
          type: BookmarkTypes.LINK,
        })
        const bookmark2 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/combo2',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'test-human' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark2.id,
          attach: [{ tagName: 'test-used' }],
          detach: [],
        })

        await tagsService.create(ctx, { name: 'test-unused' })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'other-human' }],
          detach: [],
        })

        const humanTestTags = await tagsService.list(ctx, {
          nameContains: 'test',
          attachedBy: 'human',
        })
        expect(humanTestTags.tags.length).toBe(2)

        const humanTestNames = humanTestTags.tags.map(tag => tag.name)
        expect(humanTestNames).toContain('test-human')
        expect(humanTestNames).toContain('test-used')
        expect(humanTestNames).not.toContain('test-unused')
        expect(humanTestNames).not.toContain('other-human')

        const unusedTestTags = await tagsService.list(ctx, {
          nameContains: 'test',
          attachedBy: 'none',
        })
        expect(unusedTestTags.tags.length).toBe(1)
        expect(unusedTestTags.tags[0].name).toBe('test-unused')
      })

      it<CustomTestContext>('all parameters together', async ({ ctxFor }) => {
        const ctx = ctxFor(0)

        const bookmark1 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/all1',
          type: BookmarkTypes.LINK,
        })
        const bookmark2 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/all2',
          type: BookmarkTypes.LINK,
        })
        const bookmark3 = await bookmarksService.createBookmark(ctx, {
          url: 'https://example.com/all3',
          type: BookmarkTypes.LINK,
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark1.id,
          attach: [{ tagName: 'filter-high' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark2.id,
          attach: [{ tagName: 'filter-high' }, { tagName: 'filter-low' }],
          detach: [],
        })

        await bookmarksService.updateTags(ctx, {
          bookmarkId: bookmark3.id,
          attach: [{ tagName: 'filter-high' }],
          detach: [],
        })

        const result = await tagsService.list(ctx, {
          nameContains: 'filter',
          attachedBy: 'human',
          sortBy: 'usage',
          limit: 1,
          cursor: { page: 0 },
        })

        expect(result.tags.length).toBe(1)
        expect(result.tags[0].name).toBe('filter-high')
        expect(result.tags[0].numBookmarks).toBe(3)
        expect(result.nextCursor).not.toBeNull()

        const secondPage = await tagsService.list(ctx, {
          nameContains: 'filter',
          attachedBy: 'human',
          sortBy: 'usage',
          limit: 1,
          cursor: result.nextCursor!,
        })

        expect(secondPage.tags.length).toBe(1)
        expect(secondPage.tags[0].name).toBe('filter-low')
        expect(secondPage.tags[0].numBookmarks).toBe(1)
        expect(secondPage.nextCursor).toBeNull()
      })
    })
  })

  it<CustomTestContext>('create strips extra leading hashes', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)

    const created = await tagsService.create(ctx, { name: '##demo' })
    expect(created.name).toBe('demo')

    const row = await db.query.bookmarkTags.findFirst({
      where: eq(bookmarkTags.id, created.id),
    })
    expect(row?.name).toBe('demo')
  })

  it<CustomTestContext>('update normalizes leading hashes', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)

    const created = await tagsService.create(ctx, { name: '#foo' })
    const updated = await tagsService.update(ctx, {
      tagId: created.id,
      name: '##bar',
    })

    expect(updated.name).toBe('bar')

    const row = await db.query.bookmarkTags.findFirst({
      where: eq(bookmarkTags.id, updated.id),
    })
    expect(row?.name).toBe('bar')
  })
})
