import type { CustomTestContext } from '../test-utils'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { beforeEach, describe, expect, it } from 'vitest'
import { bookmarksService, highlightsService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('highlights Service', () => {
  it<CustomTestContext>('create highlight', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    const highlight = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Test highlight text',
      note: 'Test note',
    })

    const res = await highlightsService.get(ctx, { highlightId: highlight.id })
    expect(res.bookmarkId).toEqual(bookmarkId)
    expect(res.startOffset).toEqual(10)
    expect(res.endOffset).toEqual(20)
    expect(res.color).toEqual('yellow')
    expect(res.text).toEqual('Test highlight text')
    expect(res.note).toEqual('Test note')
  })

  it<CustomTestContext>('delete highlight', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    const highlight = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Test highlight text',
      note: 'Test note',
    })

    await highlightsService.get(ctx, { highlightId: highlight.id })
    await highlightsService.delete(ctx, { highlightId: highlight.id })

    await expect(async () => highlightsService.get(ctx, { highlightId: highlight.id })).rejects.toThrow(
      /Highlight not found/,
    )
  })

  it<CustomTestContext>('update highlight', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    const highlight = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Original text',
      note: 'Original note',
    })

    await highlightsService.update(ctx, {
      highlightId: highlight.id,
      color: 'blue',
    })

    const res = await highlightsService.get(ctx, { highlightId: highlight.id })
    expect(res.color).toEqual('blue')
    expect(res.text).toEqual('Original text')
  })

  it<CustomTestContext>('get highlight', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    const createdHighlight = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Test text',
      note: 'Test note',
    })

    const res = await highlightsService.get(ctx, {
      highlightId: createdHighlight.id,
    })
    expect(res.id).toEqual(createdHighlight.id)
    expect(res.bookmarkId).toEqual(bookmarkId)
  })

  it<CustomTestContext>('get highlights for bookmark', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    const highlight1 = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Highlight 1',
      note: '',
    })

    const highlight2 = await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 30,
      endOffset: 40,
      color: 'blue',
      text: 'Highlight 2',
      note: '',
    })

    const res = await highlightsService.getForBookmark(ctx, { bookmarkId })
    expect(res.highlights.length).toBeGreaterThanOrEqual(2)
    expect(res.highlights.some(h => h.id === highlight1.id)).toBeTruthy()
    expect(res.highlights.some(h => h.id === highlight2.id)).toBeTruthy()
  })

  it<CustomTestContext>('get all highlights with pagination', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkId = bookmark.id

    await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'Highlight 1',
      note: '',
    })
    await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 30,
      endOffset: 40,
      color: 'blue',
      text: 'Highlight 2',
      note: '',
    })
    await highlightsService.create(ctx, {
      bookmarkId,
      startOffset: 50,
      endOffset: 60,
      color: 'green',
      text: 'Highlight 3',
      note: '',
    })

    const res = await highlightsService.getAll(ctx, { limit: 2 })
    expect(res.highlights.length).toEqual(2)
    expect(res.nextCursor).toBeDefined()
  })

  it<CustomTestContext>('privacy for highlights', async ({ ctxFor }) => {
    const ctx1 = ctxFor(0)
    const ctx2 = ctxFor(1)

    const bookmarkUser1 = await bookmarksService.createBookmark(ctx1, {
      url: 'https://user1-example.com',
      type: BookmarkTypes.LINK,
    })
    const bookmarkUser2 = await bookmarksService.createBookmark(ctx2, {
      url: 'https://user2-example.com',
      type: BookmarkTypes.LINK,
    })

    const highlightUser1 = await highlightsService.create(ctx1, {
      bookmarkId: bookmarkUser1.id,
      startOffset: 10,
      endOffset: 20,
      color: 'yellow',
      text: 'User1 highlight',
      note: '',
    })

    const highlightUser2 = await highlightsService.create(ctx2, {
      bookmarkId: bookmarkUser2.id,
      startOffset: 10,
      endOffset: 20,
      color: 'blue',
      text: 'User2 highlight',
      note: '',
    })

    await expect(async () => highlightsService.get(ctx1, { highlightId: highlightUser2.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )

    await expect(async () => highlightsService.get(ctx2, { highlightId: highlightUser1.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )
  })

  it<CustomTestContext>("getAll and search return the bookmark's title and url", async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const untitled = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/untitled',
      type: BookmarkTypes.LINK,
    })
    const titled = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com/titled',
      type: BookmarkTypes.LINK,
      title: 'A custom title',
    })
    const note = await bookmarksService.createBookmark(ctx, {
      text: 'A text bookmark',
      type: BookmarkTypes.TEXT,
    })

    for (const { id } of [untitled, titled, note]) {
      await highlightsService.create(ctx, {
        bookmarkId: id,
        startOffset: 0,
        endOffset: 5,
        color: 'yellow',
        text: `quote ${id}`,
        note: null,
      })
    }

    const bookmarkOf = (highlights: { bookmarkId: string; bookmark: unknown }[], bookmarkId: string) =>
      highlights.find(h => h.bookmarkId === bookmarkId)?.bookmark

    const { highlights } = await highlightsService.getAll(ctx, {})
    expect(bookmarkOf(highlights, untitled.id)).toEqual({
      title: 'https://example.com/untitled',
      url: 'https://example.com/untitled',
    })
    expect(bookmarkOf(highlights, titled.id)).toEqual({
      title: 'A custom title',
      url: 'https://example.com/titled',
    })
    expect(bookmarkOf(highlights, note.id)).toEqual({
      title: null,
      url: null,
    })

    const found = await highlightsService.search(ctx, {
      text: `quote ${titled.id}`,
    })
    expect(found.highlights.map(h => h.bookmark)).toEqual([
      { title: 'A custom title', url: 'https://example.com/titled' },
    ])
  })

  it<CustomTestContext>('getAll and search filter by color', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    for (const color of ['red', 'blue'] as const) {
      await highlightsService.create(ctx, {
        bookmarkId: bookmark.id,
        startOffset: 0,
        endOffset: 5,
        color,
        text: 'shared words',
        note: null,
      })
    }

    const reds = await highlightsService.getAll(ctx, { color: 'red' })
    expect(reds.highlights.map(h => h.color)).toEqual(['red'])

    const blues = await highlightsService.search(ctx, {
      text: 'shared',
      color: 'blue',
    })
    expect(blues.highlights.map(h => h.color)).toEqual(['blue'])

    const none = await highlightsService.getAll(ctx, { color: 'green' })
    expect(none.highlights).toEqual([])

    const everything = await highlightsService.getAll(ctx, {})
    expect(everything.highlights).toHaveLength(2)
  })

  it<CustomTestContext>('getAll keeps paginating through the join', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      url: 'https://example.com',
      type: BookmarkTypes.LINK,
    })
    for (let i = 0; i < 3; i++) {
      await highlightsService.create(ctx, {
        bookmarkId: bookmark.id,
        startOffset: i,
        endOffset: i + 1,
        color: 'yellow',
        text: `quote ${i}`,
        note: null,
      })
    }

    const first = await highlightsService.getAll(ctx, { limit: 2 })
    expect(first.highlights).toHaveLength(2)
    expect(first.nextCursor).not.toBeNull()

    const second = await highlightsService.getAll(ctx, {
      limit: 2,
      cursor: first.nextCursor,
    })
    expect(second.highlights).toHaveLength(1)
    expect(second.nextCursor).toBeNull()

    const ids = [...first.highlights, ...second.highlights].map(h => h.id)
    expect(new Set(ids).size).toBe(3)
  })
})
