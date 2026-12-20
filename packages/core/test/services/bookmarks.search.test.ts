import type { CustomTestContext } from '../test-utils'
import serverConfig from '@liteuni/litekeep-shared/config'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bookmarksService } from '../../src/services/index'
import { buildTestContext, defaultBeforeEach } from '../test-utils'

const searchMocks = vi.hoisted(() => ({
  search: vi.fn(),
  vectorSearch: vi.fn(),
  buildEmbeddingClient: vi.fn(),
  getVectorStoreClient: vi.fn(),
  getRateLimitClient: vi.fn(),
  getSearchClient: vi.fn(),
  checkRateLimit: vi.fn<(cfg: { name: string }) => Promise<{ allowed: boolean; resetInSeconds: number }>>(),
}))

vi.mock('@liteuni/litekeep-shared/inference', () => ({
  EmbeddingClientFactory: {
    build: searchMocks.buildEmbeddingClient,
  },
}))

vi.mock('@liteuni/litekeep-shared/search', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-shared/search')>()),
  getSearchClient: searchMocks.getSearchClient,
}))

vi.mock('@liteuni/litekeep-shared/vector-store', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-shared/vector-store')>()),
  getVectorStoreClient: searchMocks.getVectorStoreClient,
}))

vi.mock('@liteuni/litekeep-shared/ratelimiting', async original => ({
  ...(await original<typeof import('@liteuni/litekeep-shared/ratelimiting')>()),
  getRateLimitClient: searchMocks.getRateLimitClient,
}))

const originalSemanticSearchFeature = serverConfig.experimentalFeatures.semanticSearch
const originalEmbeddingAutoIndexing = serverConfig.embedding.enableAutoIndexing

beforeEach<CustomTestContext>(async context => {
  await defaultBeforeEach(true)(context)
  searchMocks.search.mockReset()
  searchMocks.vectorSearch.mockReset()
  searchMocks.buildEmbeddingClient.mockReset()
  searchMocks.getVectorStoreClient.mockReset()
  searchMocks.getRateLimitClient.mockReset()
  searchMocks.getSearchClient.mockReset()
  searchMocks.checkRateLimit.mockReset()
  searchMocks.getSearchClient.mockResolvedValue({ search: searchMocks.search })
  searchMocks.getVectorStoreClient.mockResolvedValue({
    search: searchMocks.vectorSearch,
  })
  searchMocks.getRateLimitClient.mockResolvedValue(null)
  serverConfig.experimentalFeatures.semanticSearch = true
  serverConfig.embedding.enableAutoIndexing = true
})

afterAll(() => {
  serverConfig.experimentalFeatures.semanticSearch = originalSemanticSearchFeature
  serverConfig.embedding.enableAutoIndexing = originalEmbeddingAutoIndexing
})

function mockEmbeddingInfra() {
  const generateEmbeddingFromText = vi.fn(async () => ({
    embeddings: [[0.1, 0.2]],
    promptTokens: 1,
    totalTokens: 1,
  }))
  searchMocks.buildEmbeddingClient.mockReturnValue({
    generateEmbeddingFromText,
  })
  return generateEmbeddingFromText
}

describe('bookmark search modes', () => {
  it<CustomTestContext>('rejects semantic modes when the experimental feature is disabled', async ({ ctxFor }) => {
    serverConfig.experimentalFeatures.semanticSearch = false

    await expect(
      bookmarksService.searchBookmarks(ctxFor(0), {
        text: 'query',
        searchMode: 'semantic',
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Semantic search is not enabled',
    })
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
  })

  for (const searchMode of ['semantic', 'hybrid'] as const) {
    it<CustomTestContext>(`rate limits ${searchMode} search`, async ({ db, users }) => {
      searchMocks.checkRateLimit.mockResolvedValue({
        allowed: true,
        resetInSeconds: 0,
      })
      searchMocks.getRateLimitClient.mockResolvedValue({
        checkRateLimit: searchMocks.checkRateLimit,
      })
      mockEmbeddingInfra()
      searchMocks.vectorSearch.mockResolvedValue({ hits: [] })
      searchMocks.search.mockResolvedValue({ hits: [], totalHits: 0 })
      const wasRateLimitingEnabled = serverConfig.rateLimiting.enabled
      serverConfig.rateLimiting.enabled = true

      try {
        const sessionCtx = buildTestContext(db, { id: users[0].id, role: 'user' }, { type: 'session' }, '127.0.0.1')

        await bookmarksService.searchBookmarks(sessionCtx, {
          text: 'query',
          searchMode,
        })

        expect(searchMocks.checkRateLimit).toHaveBeenCalledWith(
          {
            name: 'bookmarks.searchBookmarks.semantic',
            windowMs: 60_000,
            maxRequests: 300,
          },
          `user:${users[0].id}:bookmarks.searchBookmarks.semantic`,
        )

        searchMocks.checkRateLimit.mockImplementation(async cfg =>
          cfg.name === 'bookmarks.searchBookmarks.semantic'
            ? { allowed: false, resetInSeconds: 10 }
            : { allowed: true, resetInSeconds: 0 },
        )
        await expect(
          bookmarksService.searchBookmarks(sessionCtx, {
            text: 'query',
            searchMode,
          }),
        ).rejects.toMatchObject({
          code: 'TOO_MANY_REQUESTS',
          status: 429,
        })
      } finally {
        serverConfig.rateLimiting.enabled = wasRateLimitingEnabled
      }
    })
  }

  it<CustomTestContext>('does not apply the semantic search rate limit to full-text search', async ({ db, users }) => {
    searchMocks.search.mockResolvedValue({ hits: [], totalHits: 0 })
    searchMocks.checkRateLimit.mockResolvedValue({
      allowed: true,
      resetInSeconds: 0,
    })
    searchMocks.getRateLimitClient.mockResolvedValue({
      checkRateLimit: searchMocks.checkRateLimit,
    })
    const wasRateLimitingEnabled = serverConfig.rateLimiting.enabled
    serverConfig.rateLimiting.enabled = true

    try {
      const sessionCtx = buildTestContext(db, { id: users[0].id, role: 'user' }, { type: 'session' }, '127.0.0.1')
      await bookmarksService.searchBookmarks(sessionCtx, {
        text: 'query',
        searchMode: 'fts',
      })

      expect(searchMocks.checkRateLimit).not.toHaveBeenCalledWith(
        expect.objectContaining({ name: 'bookmarks.searchBookmarks.semantic' }),
        expect.anything(),
      )
    } finally {
      serverConfig.rateLimiting.enabled = wasRateLimitingEnabled
    }
  })

  it<CustomTestContext>('defaults to full-text search', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'full text result',
    })
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'result',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('pages full-text results by asking for one extra hit', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const [first, second] = await Promise.all(
      ['paged one', 'paged two'].map(async text =>
        bookmarksService.createBookmark(ctx, {
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    )
    searchMocks.search.mockResolvedValueOnce({
      hits: [{ id: first.id }, { id: second.id }],
      processingTimeMs: 1,
    })
    const page1 = await bookmarksService.searchBookmarks(ctx, {
      text: 'paged',
      limit: 1,
    })
    expect(searchMocks.search).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 2, offset: 0 }))
    expect(page1.bookmarks.map(item => item.id)).toEqual([first.id])
    expect(page1.nextCursor).toEqual({ ver: 1, offset: 1 })

    searchMocks.search.mockResolvedValueOnce({
      hits: [{ id: second.id }],
      processingTimeMs: 1,
    })
    const page2 = await bookmarksService.searchBookmarks(ctx, {
      text: 'paged',
      limit: 1,
      cursor: page1.nextCursor!,
    })
    expect(page2.bookmarks.map(item => item.id)).toEqual([second.id])
    expect(page2.nextCursor).toBeNull()
  })

  it<CustomTestContext>('fuses full-text and semantic rankings', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const [ftsOnly, shared, semanticOnly] = await Promise.all(
      ['full text', 'shared', 'semantic'].map(async text =>
        bookmarksService.createBookmark(ctx, {
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    )
    searchMocks.search.mockResolvedValue({
      hits: [
        { id: ftsOnly.id, score: 1 },
        { id: shared.id, score: 0.5 },
      ],
      totalHits: 2,
      processingTimeMs: 1,
    })
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [
        { id: semanticOnly.id, score: 0.95 },
        { id: shared.id, score: 0.9 },
      ],
      processingTimeMs: 1,
    })
    const generateEmbeddingFromText = mockEmbeddingInfra()

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'meaningful query',
      searchMode: 'hybrid',
    })

    expect(result.bookmarks[0]?.id).toBe(shared.id)
    expect(new Set(result.bookmarks.slice(1).map(item => item.id))).toEqual(new Set([ftsOnly.id, semanticOnly.id]))
    expect(generateEmbeddingFromText).toHaveBeenCalledWith(['meaningful query'])
    expect(searchMocks.vectorSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        vector: [0.1, 0.2],
        limit: 100,
        userId: ctx.user.id,
        filter: [],
      }),
    )
    expect(searchMocks.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }))
  })

  it<CustomTestContext>('fuses full-text candidates in score order', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const [newer, better] = await Promise.all(
      ['newer match', 'better match'].map(async text =>
        bookmarksService.createBookmark(ctx, {
          type: BookmarkTypes.TEXT,
          text,
        }),
      ),
    )
    searchMocks.search.mockResolvedValue({
      hits: [
        { id: newer.id, score: 0.5 },
        { id: better.id, score: 2 },
      ],
      processingTimeMs: 1,
    })
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [],
      processingTimeMs: 1,
    })
    mockEmbeddingInfra()

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'match',
      searchMode: 'hybrid',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([better.id, newer.id])
  })

  it<CustomTestContext>('falls back to full-text search when hybrid infrastructure is unavailable', async ({
    ctxFor,
  }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'fallback result',
    })
    searchMocks.buildEmbeddingClient.mockReturnValue(null)
    searchMocks.getVectorStoreClient.mockResolvedValue(null)
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'fallback',
      searchMode: 'hybrid',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
    expect(searchMocks.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 21, offset: 0 }))
  })

  it<CustomTestContext>('falls back when the hybrid vector store fails to initialize', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'vector initialization fallback',
    })
    mockEmbeddingInfra()
    searchMocks.getVectorStoreClient.mockRejectedValue(new Error('vector store unavailable'))
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'fallback',
      searchMode: 'hybrid',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 21, offset: 0 }))
  })

  it<CustomTestContext>('falls back to a correctly paginated full-text page when hybrid vector search fails', async ({
    ctxFor,
  }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'runtime fallback',
    })
    mockEmbeddingInfra()
    searchMocks.vectorSearch.mockRejectedValue(new Error('vector query unavailable'))
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 41,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'fallback',
      searchMode: 'hybrid',
      limit: 10,
      cursor: { ver: 1, offset: 40 },
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.search).toHaveBeenNthCalledWith(1, expect.objectContaining({ limit: 100 }))
    expect(searchMocks.search).toHaveBeenNthCalledWith(2, expect.objectContaining({ limit: 11, offset: 40 }))
  })

  it<CustomTestContext>('falls back when hybrid embedding generation fails', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'embedding fallback',
    })
    const generateEmbeddingFromText = mockEmbeddingInfra()
    generateEmbeddingFromText.mockRejectedValue(new Error('embedding provider unavailable'))
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'fallback',
      searchMode: 'hybrid',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.search).toHaveBeenCalledTimes(2)
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('falls back to full-text search for filter-only hybrid queries', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'favourited bookmark',
      favourited: true,
    })
    mockEmbeddingInfra()
    searchMocks.search.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 1 }],
      totalHits: 1,
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'is:fav',
      searchMode: 'hybrid',
      sortOrder: 'desc',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('rejects filter-only semantic queries', async ({ ctxFor }) => {
    mockEmbeddingInfra()

    await expect(
      bookmarksService.searchBookmarks(ctxFor(0), {
        text: 'is:fav',
        searchMode: 'semantic',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(searchMocks.vectorSearch).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('rejects semantic search when its infrastructure is unavailable', async ({ ctxFor }) => {
    searchMocks.buildEmbeddingClient.mockReturnValue(null)
    searchMocks.getVectorStoreClient.mockResolvedValue(null)

    await expect(
      bookmarksService.searchBookmarks(ctxFor(0), {
        text: 'semantic query',
        searchMode: 'semantic',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it<CustomTestContext>('preserves semantic search runtime failures', async ({ ctxFor }) => {
    mockEmbeddingInfra()
    searchMocks.vectorSearch.mockRejectedValue(new Error('vector query unavailable'))

    await expect(
      bookmarksService.searchBookmarks(ctxFor(0), {
        text: 'semantic query',
        searchMode: 'semantic',
      }),
    ).rejects.toThrow('vector query unavailable')
    expect(searchMocks.search).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('rejects date sorting for semantic and hybrid search', async ({ ctxFor }) => {
    mockEmbeddingInfra()

    await expect(
      bookmarksService.searchBookmarks(ctxFor(0), {
        text: 'semantic query',
        searchMode: 'hybrid',
        sortOrder: 'desc',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it<CustomTestContext>('drops semantic hits below the similarity threshold', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'semantic result',
    })
    mockEmbeddingInfra()
    searchMocks.vectorSearch.mockResolvedValue({
      hits: [{ id: bookmark.id, score: 0.9 }],
      processingTimeMs: 1,
    })

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'meaningful query',
      searchMode: 'semantic',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([bookmark.id])
    expect(searchMocks.vectorSearch).toHaveBeenCalledWith(expect.objectContaining({ rankingScoreThreshold: 0.6 }))
    expect(searchMocks.search).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('evaluates qualifier-only queries in sqlite when search client is unconfigured', async ({
    ctxFor,
  }) => {
    const ctx = ctxFor(0)
    const fav = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'favourite note',
      favourited: true,
    })
    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'regular note',
      favourited: false,
    })
    searchMocks.getSearchClient.mockResolvedValueOnce(null)

    const result = await bookmarksService.searchBookmarks(ctx, {
      text: 'is:fav',
      searchMode: 'fts',
    })

    expect(result.bookmarks.map(item => item.id)).toEqual([fav.id])
    expect(result.nextCursor).toBeNull()
  })

  it<CustomTestContext>('falls back to paginated sqlite search for text and matcher queries without search client', async ({
    ctxFor,
  }) => {
    const ctx = ctxFor(0)
    const first = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'alpha sqlite match',
      favourited: true,
      createdAt: new Date('2024-01-01T00:00:00Z'),
    })
    const second = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'beta sqlite match',
      favourited: true,
      createdAt: new Date('2024-01-02T00:00:00Z'),
    })
    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'gamma sqlite match',
      favourited: false,
      createdAt: new Date('2024-01-03T00:00:00Z'),
    })
    searchMocks.getSearchClient.mockResolvedValue(null)

    const page1 = await bookmarksService.searchBookmarks(ctx, {
      text: 'is:fav sqlite',
      searchMode: 'fts',
      sortOrder: 'asc',
      limit: 1,
    })
    expect(page1.bookmarks.map(item => item.id)).toEqual([first.id])
    expect(page1.nextCursor).toEqual({ ver: 1, offset: 1 })

    const page2 = await bookmarksService.searchBookmarks(ctx, {
      text: 'is:fav sqlite',
      searchMode: 'fts',
      sortOrder: 'asc',
      limit: 1,
      cursor: page1.nextCursor!,
    })
    expect(page2.bookmarks.map(item => item.id)).toEqual([second.id])
    expect(page2.nextCursor).toBeNull()
  })
})
