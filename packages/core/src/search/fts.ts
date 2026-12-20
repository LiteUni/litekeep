import type { D1DatabaseBinding, LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { BookmarkSearchDocument, SearchResponse } from '@liteuni/litekeep-shared/search'
import { isDatabaseBinding, resolveDatabase } from '@liteuni/litekeep-db'

function getDatabase(d1OrEnv: D1DatabaseBinding | LitekeepEnv): D1DatabaseBinding {
  return isDatabaseBinding(d1OrEnv) ? d1OrEnv : resolveDatabase(d1OrEnv)
}

export interface FtsSearchOptions {
  userId: string
  query: string
  filterBookmarkIds?: string[]
  limit?: number
  offset?: number
  sortOrder?: 'relevance' | 'asc' | 'desc'
}

const ftsBm25Expr = 'bm25(bookmarks_fts, 0.0, 0.0, 3.0, 8.0, 4.0, 5.0, 4.0, 2.0, 2.0, 2.0, 6.0)'

/** Quote every token as an FTS5 phrase so punctuation and operators never trigger syntax errors */
export function buildFtsQuery(query: string): string {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(token => token.length > 0)
  return tokens.map(token => `"${token.replaceAll('"', '""')}"`).join(' ')
}

export async function indexBookmarkFts(
  d1OrEnv: D1DatabaseBinding | LitekeepEnv,
  doc: BookmarkSearchDocument,
): Promise<void> {
  const d1 = getDatabase(d1OrEnv)
  const title = [doc.title, doc.linkTitle].filter((part): part is string => Boolean(part)).join(' ')
  const content = [doc.content, doc.metadata, doc.fileName].filter((part): part is string => Boolean(part)).join(' ')
  const tags = doc.tags.join(' ')

  await d1.batch([
    d1.prepare('DELETE FROM bookmarks_fts WHERE bookmarkId = ?').bind(doc.id),
    d1
      .prepare(
        `INSERT INTO bookmarks_fts (bookmarkId, userId, url, title, description, note, summary, content, author, publisher, tags)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        doc.id,
        doc.userId,
        doc.url ?? '',
        title,
        doc.description ?? '',
        doc.note ?? '',
        doc.summary ?? '',
        content,
        doc.author ?? '',
        doc.publisher ?? '',
        tags,
      ),
  ])
}

export async function deleteBookmarkFts(
  d1OrEnv: D1DatabaseBinding | LitekeepEnv,
  bookmarkId: string,
  userId?: string,
): Promise<void> {
  const d1 = getDatabase(d1OrEnv)
  if (userId !== undefined) {
    await d1.prepare('DELETE FROM bookmarks_fts WHERE bookmarkId = ? AND userId = ?').bind(bookmarkId, userId).run()
    return
  }
  await d1.prepare('DELETE FROM bookmarks_fts WHERE bookmarkId = ?').bind(bookmarkId).run()
}

export async function deleteUserFts(d1OrEnv: D1DatabaseBinding | LitekeepEnv, userId: string): Promise<void> {
  const d1 = getDatabase(d1OrEnv)
  await d1.prepare('DELETE FROM bookmarks_fts WHERE userId = ?').bind(userId).run()
}

export async function clearAllFts(d1OrEnv: D1DatabaseBinding | LitekeepEnv): Promise<void> {
  const d1 = getDatabase(d1OrEnv)
  await d1.prepare('DELETE FROM bookmarks_fts').run()
}

export async function checkFtsHealth(d1OrEnv: D1DatabaseBinding | LitekeepEnv): Promise<void> {
  const d1 = getDatabase(d1OrEnv)
  await d1.prepare('SELECT bookmarkId FROM bookmarks_fts LIMIT 1').all()
}

export async function searchBookmarksFts(
  d1OrEnv: D1DatabaseBinding | LitekeepEnv,
  options: FtsSearchOptions,
): Promise<SearchResponse> {
  const startedAt = Date.now()
  if (options.filterBookmarkIds !== undefined && options.filterBookmarkIds.length === 0) {
    return { hits: [], totalHits: 0, processingTimeMs: 0 }
  }
  const d1 = getDatabase(d1OrEnv)

  const limit = options.limit ?? 20
  const offset = options.offset ?? 0
  const sortOrder = options.sortOrder ?? 'relevance'
  const ftsQuery = buildFtsQuery(options.query)
  const hasFilterIds = options.filterBookmarkIds !== undefined
  const filterJson = hasFilterIds ? JSON.stringify(options.filterBookmarkIds) : null

  if (ftsQuery.length === 0) {
    const filterClause = hasFilterIds ? ' AND id IN (SELECT value FROM json_each(?))' : ''
    const orderDirection = sortOrder === 'asc' ? 'ASC' : 'DESC'
    const bindValues: unknown[] = hasFilterIds ? [options.userId, filterJson] : [options.userId]

    const [rowsResult, countResult] = await d1.batch<{ id?: string; total?: number }>([
      d1
        .prepare(
          `SELECT id FROM bookmarks WHERE userId = ?${filterClause} ORDER BY lastSavedAt ${orderDirection}, id DESC LIMIT ? OFFSET ?`,
        )
        .bind(...bindValues, limit, offset),
      d1.prepare(`SELECT COUNT(*) AS total FROM bookmarks WHERE userId = ?${filterClause}`).bind(...bindValues),
    ])

    const hits = rowsResult.results.map((row, index) => ({
      id: row.id as string,
      score: Math.max(0, rowsResult.results.length - index),
    }))
    const totalHits = Number(countResult.results[0]?.total ?? hits.length)
    return { hits, totalHits, processingTimeMs: Date.now() - startedAt }
  }

  const filterClause = hasFilterIds ? ' AND f.bookmarkId IN (SELECT value FROM json_each(?))' : ''
  const baseBindings: unknown[] = hasFilterIds ? [ftsQuery, options.userId, filterJson] : [ftsQuery, options.userId]

  const searchSql =
    sortOrder === 'relevance'
      ? `SELECT f.bookmarkId AS id, -(${ftsBm25Expr}) AS score
         FROM bookmarks_fts f
         WHERE bookmarks_fts MATCH ? AND f.userId = ?${filterClause}
         ORDER BY ${ftsBm25Expr} ASC, f.bookmarkId DESC
         LIMIT ? OFFSET ?`
      : `SELECT f.bookmarkId AS id, -(${ftsBm25Expr}) AS score
         FROM bookmarks_fts f
         INNER JOIN bookmarks b ON b.id = f.bookmarkId
         WHERE bookmarks_fts MATCH ? AND f.userId = ?${filterClause}
         ORDER BY b.lastSavedAt ${sortOrder === 'asc' ? 'ASC' : 'DESC'}, f.bookmarkId DESC
         LIMIT ? OFFSET ?`

  const countSql = `SELECT COUNT(*) AS total
                    FROM bookmarks_fts f
                    WHERE bookmarks_fts MATCH ? AND f.userId = ?${filterClause}`

  const [rowsResult, countResult] = await d1.batch<{ id?: string; score?: number; total?: number }>([
    d1.prepare(searchSql).bind(...baseBindings, limit, offset),
    d1.prepare(countSql).bind(...baseBindings),
  ])

  const hits = rowsResult.results.map(row => ({
    id: row.id as string,
    score: Number(row.score ?? 0),
  }))
  const totalHits = Number(countResult.results[0]?.total ?? hits.length)

  return {
    hits,
    totalHits,
    processingTimeMs: Date.now() - startedAt,
  }
}
