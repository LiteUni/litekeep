import { bookmarks, users } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildFtsQuery,
  clearAllFts,
  deleteBookmarkFts,
  deleteUserFts,
  deleteUserVectors,
  indexBookmarkFts,
  queryVectors,
  searchBookmarksFts,
  upsertVectors,
} from '../../src/search/index'
import { createTestEnv, getTestDB, resetTestDB } from '../test-utils'

beforeEach(async () => {
  await resetTestDB()
})

describe('d1 FTS5 search', () => {
  it('quotes tokens safely and escapes double quotes', () => {
    expect(buildFtsQuery('  foo-bar:baz  c++  "quoted"  AND ')).toBe('"foo-bar:baz" "c++" """quoted""" "AND"')
    expect(buildFtsQuery('   ')).toBe('')
  })

  it('indexes, ranks by bm25 weights, filters over 100 ids, and deletes cleanly', async () => {
    const env = createTestEnv()
    await indexBookmarkFts(env.DB, {
      id: 'b-title',
      userId: 'u1',
      title: 'Cloudflare Workers',
      content: 'edge notes',
      tags: [],
    })
    await indexBookmarkFts(env.DB, {
      id: 'b-body',
      userId: 'u1',
      title: 'General notes',
      content: 'mentions Cloudflare briefly',
      tags: [],
    })
    await indexBookmarkFts(env.DB, {
      id: 'b-other-user',
      userId: 'u2',
      title: 'Cloudflare private',
      tags: [],
    })

    const ranked = await searchBookmarksFts(env.DB, { userId: 'u1', query: 'Cloudflare' })
    expect(ranked.hits.map(h => h.id)).toEqual(['b-title', 'b-body'])
    expect(ranked.totalHits).toBe(2)

    const manyIds = [...Array.from({ length: 120 }, (_, i) => `missing-${i}`), 'b-body']
    const filtered = await searchBookmarksFts(env.DB, {
      userId: 'u1',
      query: 'Cloudflare',
      filterBookmarkIds: manyIds,
    })
    expect(filtered.hits.map(h => h.id)).toEqual(['b-body'])

    const emptyFilter = await searchBookmarksFts(env.DB, {
      userId: 'u1',
      query: 'Cloudflare',
      filterBookmarkIds: [],
    })
    expect(emptyFilter.hits).toEqual([])

    await deleteBookmarkFts(env.DB, 'b-title', 'u1')
    expect((await searchBookmarksFts(env.DB, { userId: 'u1', query: 'Cloudflare' })).hits.map(h => h.id)).toEqual([
      'b-body',
    ])

    await deleteUserFts(env.DB, 'u1')
    expect((await searchBookmarksFts(env.DB, { userId: 'u1', query: 'Cloudflare' })).hits).toEqual([])

    await clearAllFts(env.DB)
    expect((await searchBookmarksFts(env.DB, { userId: 'u2', query: 'Cloudflare' })).hits).toEqual([])
  })
})

describe('vectorize wrapper', () => {
  it('upserts, queries by user namespace, and deletes user vectors from D1', async () => {
    const db = getTestDB()
    await db.insert(users).values({ id: 'u-vec', name: 'Vec', email: 'vec@test.com' })
    await db.insert(bookmarks).values([
      { id: 'bv1', userId: 'u-vec', type: BookmarkTypes.TEXT },
      { id: 'bv2', userId: 'u-vec', type: BookmarkTypes.TEXT },
    ])

    const upsert = vi.fn(async () => ({ count: 1 }))
    const query = vi.fn(async () => ({
      count: 2,
      matches: [
        { id: 'bv1', score: 0.9 },
        { id: 'bv2', score: 0.1 },
      ],
    }))
    const deleteByIds = vi.fn(async () => ({ count: 2 }))
    const env = createTestEnv({
      VECTORIZE: {
        upsert,
        query,
        deleteByIds,
        describe: vi.fn(async () => ({})),
      },
    })

    await upsertVectors(env, [{ id: 'bv1', namespace: 'u-vec', values: [1, 0] }])
    expect(upsert).toHaveBeenCalledOnce()

    const results = await queryVectors(env, {
      userId: 'u-vec',
      vector: [1, 0],
      rankingScoreThreshold: 0.5,
      limit: 10,
    })
    expect(query).toHaveBeenCalledWith([1, 0], {
      namespace: 'u-vec',
      topK: 10,
      returnMetadata: 'none',
    })
    expect(results.hits).toEqual([{ id: 'bv1', score: 0.9 }])

    await deleteUserVectors(env, db, 'u-vec')
    expect(deleteByIds).toHaveBeenCalledWith(['bv1', 'bv2'])
  })
})
