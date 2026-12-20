import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv, VectorizeVectorBinding } from '@liteuni/litekeep-shared/config'
import type { VectorSearchResponse } from '@liteuni/litekeep-shared/vector-store'
import { bookmarks } from '@liteuni/litekeep-db/schema'
import { asc, eq, gt, and } from 'drizzle-orm'
import { resolveVectorize } from './qdrant-vectorize'

const maxVectorizeDeleteBatchSize = 1000
const userVectorPageSize = 1000

export interface VectorizeQueryOptions {
  userId: string
  vector: number[]
  filterBookmarkIds?: string[]
  limit?: number
  rankingScoreThreshold?: number
}

export async function upsertVectors(env: LitekeepEnv, vectors: VectorizeVectorBinding[]): Promise<void> {
  const vectorize = resolveVectorize(env)
  if (!vectorize || vectors.length === 0) {
    return
  }
  await vectorize.upsert(vectors)
}

export async function queryVectors(env: LitekeepEnv, options: VectorizeQueryOptions): Promise<VectorSearchResponse> {
  const vectorize = resolveVectorize(env)
  if (!vectorize) {
    return { hits: [], processingTimeMs: 0 }
  }
  if (options.filterBookmarkIds !== undefined && options.filterBookmarkIds.length === 0) {
    return { hits: [], processingTimeMs: 0 }
  }

  const startedAt = Date.now()
  const filterSet = options.filterBookmarkIds !== undefined ? new Set(options.filterBookmarkIds) : null
  const requestedLimit = options.limit ?? 20
  // Over-fetch when post-filtering by allowed bookmark IDs since Vectorize filters on metadata
  const topK = filterSet !== null ? Math.min(100, Math.max(requestedLimit * 4, 20)) : Math.min(100, requestedLimit)

  const response = await vectorize.query(options.vector, {
    namespace: options.userId,
    topK,
    returnMetadata: 'none',
  })

  const hits = response.matches
    .filter(match => (filterSet === null ? true : filterSet.has(match.id)))
    .filter(match =>
      options.rankingScoreThreshold === undefined ? true : match.score >= options.rankingScoreThreshold,
    )
    .slice(0, requestedLimit)
    .map(match => ({ id: match.id, score: match.score }))

  return {
    hits,
    processingTimeMs: Date.now() - startedAt,
  }
}

export async function deleteVectorsByIds(env: LitekeepEnv, ids: string[]): Promise<void> {
  const vectorize = resolveVectorize(env)
  if (!vectorize || ids.length === 0) {
    return
  }
  for (let i = 0; i < ids.length; i += maxVectorizeDeleteBatchSize) {
    await vectorize.deleteByIds(ids.slice(i, i + maxVectorizeDeleteBatchSize))
  }
}

export async function deleteUserVectors(env: LitekeepEnv, db: DB, userId: string): Promise<void> {
  if (!resolveVectorize(env)) {
    return
  }
  let cursor: string | undefined
  for (;;) {
    const page = await db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(
        cursor !== undefined
          ? and(eq(bookmarks.userId, userId), gt(bookmarks.id, cursor))
          : eq(bookmarks.userId, userId),
      )
      .orderBy(asc(bookmarks.id))
      .limit(userVectorPageSize)

    if (page.length === 0) {
      break
    }
    await deleteVectorsByIds(
      env,
      page.map(row => row.id),
    )
    cursor = page[page.length - 1].id
    if (page.length < userVectorPageSize) {
      break
    }
  }
}

export async function describeVectorize(env: LitekeepEnv): Promise<boolean> {
  const vectorize = resolveVectorize(env)
  if (!vectorize) {
    return false
  }
  await vectorize.describe()
  return true
}
