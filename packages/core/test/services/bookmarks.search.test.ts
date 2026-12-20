import type { CustomTestContext } from '../test-utils'
import type { VectorizeIndexBinding } from '@liteuni/litekeep-shared/config'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { indexBookmarkFts } from '../../src/search/fts'
import { bookmarksService } from '../../src/services/index'
import { buildTestContext, createTestEnv, defaultBeforeEach } from '../test-utils'

const embeddingMocks = vi.hoisted(() => ({
  buildEmbeddingClient: vi.fn(),
}))

vi.mock('@liteuni/litekeep-shared/inference', () => ({
  EmbeddingClientFactory: {
    build: embeddingMocks.buildEmbeddingClient,
  },
}))

beforeEach<CustomTestContext>(async context => {
  await defaultBeforeEach(true)(context)
  embeddingMocks.buildEmbeddingClient.mockReset()
  context.env = {
    ...context.env,
    SEMANTIC_SEARCH_ENABLED: 'true',
    EMBEDDING_ENABLE_AUTO_INDEXING: 'true',
  }
})

function mockEmbeddingClient(vector = [0.1, 0.2, 0.3]) {
  const generateEmbeddingFromText = vi.fn(async () => ({
    embeddings: [vector],
    promptTokens: 1,
    totalTokens: 1,
  }))
  embeddingMocks.buildEmbeddingClient.mockReturnValue({ generateEmbeddingFromText })
  return generateEmbeddingFromText
}

function createVectorizeSpy(matches: { id: string; score: number }[] = []) {
  const query = vi.fn<VectorizeIndexBinding['query']>(async () => ({ count: matches.length, matches }))
  const vectorize: VectorizeIndexBinding = {
    upsert: vi.fn(async () => ({ count: 1 })),
    query,
    deleteByIds: vi.fn(async () => ({ count: 0 })),
    describe: vi.fn(async () => ({})),
  }
  return { vectorize, query }
}

describe('bookmark search modes (D1 FTS5 + Vectorize RRF)', () => {
  it<CustomTestContext>('rejects semantic modes when semantic search is disabled', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const { vectorize, query } = createVectorizeSpy()
    ctx.env = { ...ctx.env, SEMANTIC_SEARCH_ENABLED: 'false', VECTORIZE: vectorize }

    await expect(
      bookmarksService.searchBookmarks(ctx, {
        text: 'query',
        searchMode: 'semantic',
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Semantic search is not enabled',
    })
    expect(query).not.toHaveBeenCalled()
  })

  for (const searchMode of ['semantic', 'hybrid'] as const) {
    it<CustomTestContext>(`rate limits ${searchMode} search`, async ({ db, users }) => {
      const limitMock = vi.fn(async () => ({ success: true }))
      const { vectorize } = createVectorizeSpy()
      mockEmbeddingClient()
      const env = createTestEnv({
        SEMANTIC_SEARCH_ENABLED: 'true',
        EMBEDDING_ENABLE_AUTO_INDEXING: 'true',
        RATE_LIMITING_ENABLED: 'true',
        RATE_LIMITER: { limit: limitMock },
        VECTORIZE: vectorize,
      })
      const sessionCtx = buildTestContext(db, { id: users[0].id, role: 'user' }, { type: 'session' }, '127.0.0.1', env)

      await bookmarksService.searchBookmarks(sessionCtx, {
        text: 'query',
        searchMode,
      })

      expect(limitMock).toHaveBeenCalledWith({
        key: `user:${users[0].id}:bookmarks.searchBookmarks.semantic`,
      })
    })
  }

  it<CustomTestContext>('indexes and searches D1 FTS5 safely with punctuation and operators', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const punct = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      title: 'Edge runtime notes',
      text: 'Debugging foo-bar:baz with c++ AND "quoted" terms',
    })
    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      title: 'Unrelated',
      text: 'Completely different entry',
    })

    await indexBookmarkFts(ctx.env.DB, {
      id: punct.id,
      userId: ctx.user.id,
      title: 'Edge runtime notes',
      content: 'Debugging foo-bar:baz with c++ AND "quoted" terms',
      tags: ['cloudflare'],
    })

    const res = await bookmarksService.searchBookmarks(ctx, {
      text: 'foo-bar:baz c++',
      searchMode: 'fts',
    })
    expect(res.bookmarks.map(b => b.id)).toEqual([punct.id])

    const quotedRes = await bookmarksService.searchBookmarks(ctx, {
      text: '"quoted" NOT OR (',
      searchMode: 'fts',
    })
    expect(quotedRes.bookmarks.map(b => b.id)).toEqual([])
  })

  it<CustomTestContext>('fuses D1 FTS5 and Vectorize hits using reciprocal rank fusion', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const b1 = await bookmarksService.createBookmark(ctx, { type: BookmarkTypes.TEXT, text: 'alpha shared' })
    const b2 = await bookmarksService.createBookmark(ctx, { type: BookmarkTypes.TEXT, text: 'alpha' })
    const b3 = await bookmarksService.createBookmark(ctx, { type: BookmarkTypes.TEXT, text: 'semantic only' })

    await Promise.all([
      indexBookmarkFts(ctx.env.DB, {
        id: b1.id,
        userId: ctx.user.id,
        title: 'alpha shared',
        content: 'alpha',
        tags: [],
      }),
      indexBookmarkFts(ctx.env.DB, { id: b2.id, userId: ctx.user.id, title: 'alpha', content: '', tags: [] }),
    ])

    const { vectorize, query } = createVectorizeSpy([
      { id: b3.id, score: 0.9 },
      { id: b1.id, score: 0.8 },
    ])
    mockEmbeddingClient()
    ctx.env = { ...ctx.env, VECTORIZE: vectorize }

    const res = await bookmarksService.searchBookmarks(ctx, {
      text: 'alpha',
      searchMode: 'hybrid',
      sortOrder: 'relevance',
    })

    expect(query).toHaveBeenCalledOnce()
    const [vectorArg, optionsArg] = query.mock.calls[0]
    expect(vectorArg).toEqual([0.1, 0.2, 0.3])
    expect(optionsArg?.namespace).toBe(ctx.user.id)
    expect(typeof optionsArg?.topK).toBe('number')
    expect(optionsArg?.returnMetadata).toBe('none')
    expect(res.bookmarks[0]?.id).toBe(b1.id)
    expect(new Set(res.bookmarks.map(b => b.id))).toEqual(new Set([b1.id, b2.id, b3.id]))
  })

  it<CustomTestContext>('degrades hybrid search to D1 FTS5 when Vectorize is unbound or fails', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const b1 = await bookmarksService.createBookmark(ctx, { type: BookmarkTypes.TEXT, text: 'fallback alpha' })
    await indexBookmarkFts(ctx.env.DB, { id: b1.id, userId: ctx.user.id, title: 'fallback alpha', tags: [] })

    const unbound = await bookmarksService.searchBookmarks(ctx, {
      text: 'alpha',
      searchMode: 'hybrid',
    })
    expect(unbound.bookmarks.map(b => b.id)).toEqual([b1.id])

    const { vectorize: failingVectorize, query: failingQuery } = createVectorizeSpy()
    failingQuery.mockRejectedValueOnce(new Error('vectorize down'))
    mockEmbeddingClient()
    ctx.env = { ...ctx.env, VECTORIZE: failingVectorize }

    const degraded = await bookmarksService.searchBookmarks(ctx, {
      text: 'alpha',
      searchMode: 'hybrid',
    })
    expect(degraded.bookmarks.map(b => b.id)).toEqual([b1.id])
  })

  it<CustomTestContext>('rejects semantic search when Vectorize or embeddings are missing', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    mockEmbeddingClient()

    await expect(
      bookmarksService.searchBookmarks(ctx, {
        text: 'alpha',
        searchMode: 'semantic',
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
  })
})
