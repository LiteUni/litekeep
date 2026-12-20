import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { createDb, createLibsqlDatabase, isUniqueConstraintError, resolveDatabase } from '@liteuni/litekeep-db'
import { bookmarks, users } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { env as workerEnv } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { indexBookmarkFts, searchBookmarksFts } from '../../src/search/fts'
import { resetTestDB } from '../test-utils'

interface RecordedHranaRequest {
  url: string
  headers: Record<string, string>
  body: {
    requests: Record<string, unknown>[]
  }
}

type FakeHranaValue =
  | { type: 'null' }
  | { type: 'integer'; value: string }
  | { type: 'float'; value: number }
  | { type: 'text'; value: string }
  | { type: 'blob'; base64: string }

interface FakeHranaStmtResult {
  cols: { name: string | null }[]
  rows: FakeHranaValue[][]
  affected_row_count: number
  last_insert_rowid: string | null
}

async function parseRequestBody(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{ requests: Record<string, unknown>[] }> {
  if (input instanceof Request && init?.body === undefined) {
    return JSON.parse(await input.clone().text()) as { requests: Record<string, unknown>[] }
  }
  return JSON.parse(String(init?.body ?? '{}')) as { requests: Record<string, unknown>[] }
}

function readRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  const source = init?.headers ?? (input instanceof Request ? input.headers : undefined)
  return Object.fromEntries(new Headers(source).entries())
}

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input
  }
  return input instanceof URL ? input.toString() : input.url
}

function encodeFakeValue(value: unknown): FakeHranaValue {
  if (value === null || value === undefined) {
    return { type: 'null' }
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) && Number.isSafeInteger(value)
      ? { type: 'integer', value: String(value) }
      : { type: 'float', value }
  }
  if (typeof value === 'string') {
    return { type: 'text', value }
  }
  if (Array.isArray(value)) {
    const bytes = value.map(item => Number(item))
    return { type: 'blob', base64: btoa(String.fromCharCode(...bytes)) }
  }
  return { type: 'text', value: String(value) }
}

function decodeFakeValue(value: FakeHranaValue): unknown {
  switch (value.type) {
    case 'null':
      return null
    case 'integer':
      return Number(value.value)
    case 'float':
      return value.value
    case 'text':
      return value.value
    case 'blob': {
      const binary = atob(value.base64)
      return Uint8Array.from(binary, char => char.charCodeAt(0))
    }
  }
}

async function runOnWorkerD1(sql: string, args: FakeHranaValue[]): Promise<FakeHranaStmtResult> {
  const decodedArgs = args.map(decodeFakeValue)
  const result = await workerEnv.DB.prepare(sql)
    .bind(...decodedArgs)
    .all<Record<string, unknown>>()
  const colNames = result.results.length > 0 ? Object.keys(result.results[0]) : []
  return {
    cols: colNames.map(name => ({ name })),
    rows: result.results.map(row => colNames.map(name => encodeFakeValue(row[name]))),
    affected_row_count: Number(result.meta.changes ?? 0),
    last_insert_rowid: result.meta.last_row_id === undefined ? null : String(result.meta.last_row_id),
  }
}

async function handleHranaRequests(requests: Record<string, unknown>[]): Promise<Response> {
  const sqlCache = new Map<number, string>()
  const resolveSql = (stmt: { sql?: string; sql_id?: number }): string => {
    if (stmt.sql !== undefined) {
      return stmt.sql
    }
    return sqlCache.get(stmt.sql_id ?? -1) ?? ''
  }

  const results: Record<string, unknown>[] = []
  for (const req of requests) {
    if (req.type === 'store_sql') {
      sqlCache.set(Number(req.sql_id), String(req.sql))
      results.push({ type: 'ok', response: { type: 'store_sql' } })
    } else if (req.type === 'execute') {
      const stmt = req.stmt as { sql?: string; sql_id?: number; args: FakeHranaValue[] }
      const result = await runOnWorkerD1(resolveSql(stmt), stmt.args)
      results.push({ type: 'ok', response: { type: 'execute', result } })
    } else if (req.type === 'batch') {
      const steps = (req.batch as { steps: { stmt: { sql?: string; sql_id?: number; args: FakeHranaValue[] } }[] })
        .steps
      const stepResults: (FakeHranaStmtResult | null)[] = []
      const stepErrors: ({ message: string; code?: string } | null)[] = []
      for (const step of steps) {
        const sql = resolveSql(step.stmt)
        if (sql === 'BEGIN IMMEDIATE' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          stepResults.push({ cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null })
          stepErrors.push(null)
          continue
        }
        stepResults.push(await runOnWorkerD1(sql, step.stmt.args))
        stepErrors.push(null)
      }
      results.push({
        type: 'ok',
        response: { type: 'batch', result: { step_results: stepResults, step_errors: stepErrors } },
      })
    } else if (req.type === 'sequence') {
      results.push({ type: 'ok', response: { type: 'sequence' } })
    } else if (req.type === 'close') {
      results.push({ type: 'ok', response: { type: 'close' } })
    } else {
      throw new Error(`Unexpected request type: ${String(req.type)}`)
    }
  }
  return Response.json({ results })
}

function createD1BackedHranaFetch() {
  const requests: RecordedHranaRequest[] = []
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = resolveRequestUrl(input)
    if (url.endsWith('/v2') || url.endsWith('/v3')) {
      return new Response('v2', { status: 200 })
    }
    const headers = readRequestHeaders(input, init)
    const body = await parseRequestBody(input, init)
    requests.push({ url, headers, body })

    try {
      return await handleHranaRequests(body.requests)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const code = /UNIQUE constraint failed/i.test(message) ? 'SQLITE_CONSTRAINT_UNIQUE' : undefined
      return Response.json({
        results: [
          { type: 'error', error: { message, code } },
          { type: 'ok', response: { type: 'close' } },
        ],
      })
    }
  })

  return { fetchImpl, requests }
}

function createLibsqlEnv(url: string, authToken?: string): LitekeepEnv {
  return {
    DB: undefined,
    LIBSQL_URL: url,
    LIBSQL_AUTH_TOKEN: authToken,
  }
}

beforeEach(async () => {
  await resetTestDB()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createLibsqlDatabase', () => {
  it('encodes parameters, decodes Hrana values, preserves path prefix, and sends auth header', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        results: [
          {
            type: 'ok',
            response: {
              type: 'execute',
              result: {
                cols: [
                  { name: 'empty' },
                  { name: 'smallInt' },
                  { name: 'bigInt' },
                  { name: 'ratio' },
                  { name: 'label' },
                  { name: 'payload' },
                ],
                rows: [
                  [
                    { type: 'null' },
                    { type: 'integer', value: '42' },
                    { type: 'integer', value: '9007199254740993' },
                    { type: 'float', value: 1.5 },
                    { type: 'text', value: 'hi' },
                    { type: 'blob', base64: btoa(String.fromCharCode(10, 20, 30)) },
                  ],
                ],
                affected_row_count: 1,
                last_insert_rowid: '7',
              },
            },
          },
          { type: 'ok', response: { type: 'close' } },
        ],
      }),
    )

    const db = createLibsqlDatabase({
      url: 'libsql://db.example.com/tenant/',
      authToken: 'secret-token',
      fetchImpl,
    })

    const slicedBytes = new Uint8Array([99, 10, 20, 30, 88]).subarray(1, 4)
    const buffer = new Uint8Array([7, 8]).buffer
    const stmt = db
      .prepare('SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9')
      .bind(null, undefined, true, false, 9007199254740993n, 42, 3.25, 'hello', slicedBytes)

    const allResult = await stmt.all<Record<string, unknown>>()
    expect(allResult.success).toBe(true)
    expect(allResult.meta).toEqual({ changes: 1, last_row_id: 7, duration: 0 })
    expect(allResult.results).toEqual([
      {
        empty: null,
        smallInt: 42,
        bigInt: 9007199254740993n,
        ratio: 1.5,
        label: 'hi',
        payload: [10, 20, 30],
      },
    ])

    expect(await stmt.first('bigInt')).toBe(9007199254740993n)
    expect(await stmt.first('empty')).toBeNull()
    expect(await stmt.first()).toEqual({
      empty: null,
      smallInt: 42,
      bigInt: 9007199254740993n,
      ratio: 1.5,
      label: 'hi',
      payload: [10, 20, 30],
    })
    expect(await stmt.raw()).toEqual([[null, 42, 9007199254740993n, 1.5, 'hi', [10, 20, 30]]])

    const [firstInput, firstInit] = fetchImpl.mock.calls[0]
    expect(resolveRequestUrl(firstInput)).toBe('https://db.example.com/tenant/v2/pipeline')
    const firstHeaders = readRequestHeaders(firstInput, firstInit)
    expect(firstHeaders.authorization).toBe('Bearer secret-token')
    expect(firstHeaders['content-type']).toBe('application/json')

    const firstBody = await parseRequestBody(firstInput, firstInit)
    expect(firstBody).toEqual({
      requests: [
        {
          type: 'execute',
          stmt: {
            sql: 'SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9',
            want_rows: true,
            named_args: [],
            args: [
              { type: 'null' },
              { type: 'null' },
              { type: 'float', value: 1 },
              { type: 'float', value: 0 },
              { type: 'integer', value: '9007199254740993' },
              { type: 'float', value: 42 },
              { type: 'float', value: 3.25 },
              { type: 'text', value: 'hello' },
              { type: 'blob', base64: btoa(String.fromCharCode(10, 20, 30)) },
            ],
          },
        },
        { type: 'close' },
      ],
    })

    await db.prepare('INSERT INTO t VALUES (?)').bind(buffer).run()
    const lastCall = fetchImpl.mock.calls.at(-1)!
    const bufferBody = await parseRequestBody(lastCall[0], lastCall[1])
    expect((bufferBody.requests[0].stmt as { args: FakeHranaValue[] }).args).toEqual([
      { type: 'blob', base64: btoa(String.fromCharCode(7, 8)) },
    ])

    await expect(db.prepare('SELECT ?').bind(Number.NaN).all()).rejects.toThrow(TypeError)
    await expect(db.prepare('SELECT ?').bind(Number.POSITIVE_INFINITY).run()).rejects.toThrow(TypeError)
    await expect(db.dump()).rejects.toThrow('Database dump is not supported on libSQL HTTP connections')
  })

  it('keeps prepared statements immutable across bind() calls', async () => {
    const { fetchImpl, requests } = createD1BackedHranaFetch()
    const db = createLibsqlDatabase({ url: 'https://db.example.com', fetchImpl })

    const baseStmt = db.prepare('SELECT ? AS val')
    const stmtA = baseStmt.bind('alpha')
    const stmtB = baseStmt.bind('beta')

    expect(await stmtA.first('val')).toBe('alpha')
    expect(await stmtB.first('val')).toBe('beta')
    expect(await stmtA.first('val')).toBe('alpha')
    expect(await baseStmt.bind('gamma').first('val')).toBe('gamma')
    expect(await db.prepare('SELECT ? AS val WHERE 1 = 0').bind('none').first()).toBeNull()

    const boundArgs = requests.slice(0, 4).map(req => (req.body.requests[0].stmt as { args: FakeHranaValue[] }).args)
    expect(boundArgs).toEqual([
      [{ type: 'text', value: 'alpha' }],
      [{ type: 'text', value: 'beta' }],
      [{ type: 'text', value: 'alpha' }],
      [{ type: 'text', value: 'gamma' }],
    ])
  })

  it('runs batch in one transactional Hrana pipeline, skips empty batch, and throws step errors with code', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      if (resolveRequestUrl(input).endsWith('/v2') || resolveRequestUrl(input).endsWith('/v3')) {
        return new Response('v2', { status: 200 })
      }
      return Response.json({
        results: [
          { type: 'ok', response: { type: 'store_sql' } },
          {
            type: 'ok',
            response: {
              type: 'batch',
              result: {
                step_results: [
                  { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null },
                  { cols: [], rows: [], affected_row_count: 1, last_insert_rowid: '1' },
                  null,
                  null,
                  { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null },
                ],
                step_errors: [
                  null,
                  null,
                  { message: 'UNIQUE constraint failed: user.email', code: 'SQLITE_CONSTRAINT_UNIQUE' },
                  null,
                  null,
                ],
              },
            },
          },
          { type: 'ok', response: { type: 'close' } },
        ],
      })
    })

    const db = createLibsqlDatabase({ url: 'https://db.example.com', fetchImpl })
    expect(await db.batch([])).toEqual([])
    expect(fetchImpl).not.toHaveBeenCalled()

    const statements = [
      db.prepare('INSERT INTO user (id, name, email) VALUES (?, ?, ?)').bind('u1', 'One', 'a@test.com'),
      db.prepare('INSERT INTO user (id, name, email) VALUES (?, ?, ?)').bind('u2', 'Two', 'a@test.com'),
    ]

    let caughtError: unknown
    try {
      await db.batch(statements)
    } catch (error) {
      caughtError = error
    }

    expect(isUniqueConstraintError(caughtError)).toBe(true)
    expect(caughtError).toMatchObject({ code: 'SQLITE_CONSTRAINT_UNIQUE' })

    const pipelineCall = fetchImpl.mock.calls.find(([input]) => resolveRequestUrl(input).endsWith('/v2/pipeline'))!
    const body = await parseRequestBody(pipelineCall[0], pipelineCall[1])
    expect(body.requests).toEqual([
      { type: 'store_sql', sql_id: 0, sql: 'INSERT INTO user (id, name, email) VALUES (?, ?, ?)' },
      {
        type: 'batch',
        batch: {
          steps: [
            { stmt: { sql: 'BEGIN IMMEDIATE', args: [], named_args: [], want_rows: false } },
            {
              condition: { type: 'ok', step: 0 },
              stmt: {
                sql_id: 0,
                args: [
                  { type: 'text', value: 'u1' },
                  { type: 'text', value: 'One' },
                  { type: 'text', value: 'a@test.com' },
                ],
                named_args: [],
                want_rows: true,
              },
            },
            {
              condition: { type: 'ok', step: 1 },
              stmt: {
                sql_id: 0,
                args: [
                  { type: 'text', value: 'u2' },
                  { type: 'text', value: 'Two' },
                  { type: 'text', value: 'a@test.com' },
                ],
                named_args: [],
                want_rows: true,
              },
            },
            { condition: { type: 'ok', step: 2 }, stmt: { sql: 'COMMIT', args: [], named_args: [], want_rows: false } },
            {
              condition: { type: 'not', cond: { type: 'ok', step: 3 } },
              stmt: { sql: 'ROLLBACK', args: [], named_args: [], want_rows: false },
            },
          ],
        },
      },
      { type: 'close' },
    ])
  })

  it('supports createDb(env), Drizzle queries/batches, FTS indexing/search, and unique constraint propagation', async () => {
    const { fetchImpl, requests } = createD1BackedHranaFetch()
    vi.stubGlobal('fetch', fetchImpl)

    const env = createLibsqlEnv('libsql://litekeep-db.turso.io', 'turso-jwt')
    const db = createDb(env)

    const [createdUser] = await db
      .insert(users)
      .values({ id: 'u-libsql', name: 'Turso User', email: 'turso@test.com' })
      .returning()
    expect(createdUser.email).toBe('turso@test.com')

    const selected = await db.select().from(users).where(eq(users.id, 'u-libsql'))
    expect(selected).toHaveLength(1)
    expect(selected[0]?.name).toBe('Turso User')

    const [insertedBookmarks] = await db.batch([
      db
        .insert(bookmarks)
        .values([
          { id: 'b-libsql-1', userId: 'u-libsql', type: BookmarkTypes.TEXT },
          { id: 'b-libsql-2', userId: 'u-libsql', type: BookmarkTypes.TEXT },
        ])
        .returning(),
    ])
    expect(insertedBookmarks.map(row => row.id)).toEqual(['b-libsql-1', 'b-libsql-2'])

    await indexBookmarkFts(env, {
      id: 'b-libsql-1',
      userId: 'u-libsql',
      title: 'Turso Hrana pipeline',
      content: 'libSQL web HTTP client',
      tags: ['sqlite'],
    })

    const searchResult = await searchBookmarksFts(env, {
      userId: 'u-libsql',
      query: 'Hrana',
    })
    expect(searchResult.hits.map(hit => hit.id)).toEqual(['b-libsql-1'])
    expect(searchResult.totalHits).toBe(1)

    let duplicateError: unknown
    try {
      await db.insert(users).values({ id: 'u-dup', name: 'Dup', email: 'turso@test.com' })
    } catch (error) {
      duplicateError = error
    }
    expect(isUniqueConstraintError(duplicateError)).toBe(true)

    expect(requests.every(req => req.url === 'https://litekeep-db.turso.io/v2/pipeline')).toBe(true)
    expect(requests.every(req => req.headers.authorization === 'Bearer turso-jwt')).toBe(true)
    expect(requests.some(req => req.body.requests.some(item => item.type === 'batch'))).toBe(true)
  })

  it('throws when no database is configured and rejects HTTP error responses', async () => {
    expect(() => resolveDatabase({})).toThrow('Database is not configured: set LIBSQL_URL or bind DB')

    const failingFetch = vi.fn<typeof fetch>(async () => new Response('unauthorized', { status: 401 }))
    const db = createLibsqlDatabase({ url: 'https://db.example.com', fetchImpl: failingFetch })
    await expect(db.exec('SELECT 1')).rejects.toThrow('401')
  })
})
