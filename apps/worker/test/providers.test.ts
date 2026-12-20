import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { env as workerEnv } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, getOpenApiDocument } from '../src/app'
import { resetWorkerTestState } from './support/app-harness'

type FakeHranaValue =
  | { type: 'null' }
  | { type: 'integer'; value: string }
  | { type: 'float'; value: number }
  | { type: 'text'; value: string }
  | { type: 'blob'; base64: string }

interface FakeHranaStmt {
  sql?: string
  sql_id?: number
  args: FakeHranaValue[]
}

interface FakeHranaStmtResult {
  cols: { name: string | null }[]
  rows: FakeHranaValue[][]
  affected_row_count: number
  last_insert_rowid: string | null
}

interface HranaPipelineBody {
  requests: (
    | { type: 'store_sql'; sql_id: number; sql: string }
    | { type: 'execute'; stmt: FakeHranaStmt }
    | { type: 'batch'; batch: { steps: { stmt: FakeHranaStmt }[] } }
    | { type: 'close' }
  )[]
}

const libsqlBaseUrl = 'https://db.example.test'
const libsqlAuthToken = 'libsql-test-token'
const qdrantBaseUrl = 'https://qdrant.example.test'
const qdrantApiKey = 'qdrant-test-key'
const s3Endpoint = 'https://s3.example.test'
const queueWebhookSecret = 'queue-webhook-secret'
const queueAuthToken = 'queue-auth-token'

const baseExternalEnv: LitekeepEnv = {
  BETTER_AUTH_SECRET: 'test-secret-0123456789abcdef0123456789',
  PUBLIC_URL: 'http://localhost:8787',
  API_URL: 'http://localhost:8787',
  DB: undefined,
  ASSETS_BUCKET: undefined,
  QUEUE: undefined,
  VECTORIZE: undefined,
  LIBSQL_URL: libsqlBaseUrl,
  LIBSQL_AUTH_TOKEN: libsqlAuthToken,
  S3_ENDPOINT: s3Endpoint,
  S3_BUCKET: 'litekeep-test',
  S3_ACCESS_KEY_ID: 's3-access-key',
  S3_SECRET_ACCESS_KEY: 's3-secret-key',
  QUEUE_HTTP_URL: 'https://queue.example.test/enqueue',
  QUEUE_WEBHOOK_SECRET: queueWebhookSecret,
  VECTOR_STORE_URL: qdrantBaseUrl,
  VECTOR_STORE_API_KEY: qdrantApiKey,
  VECTOR_STORE_COLLECTION: 'bookmarks',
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
    return Number.isSafeInteger(value) ? { type: 'integer', value: String(value) } : { type: 'float', value }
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
    case 'blob':
      return Uint8Array.from(atob(value.base64), char => char.charCodeAt(0))
  }
}

async function runOnWorkerD1(sql: string, args: FakeHranaValue[]): Promise<FakeHranaStmtResult> {
  const result = await workerEnv.DB.prepare(sql)
    .bind(...args.map(decodeFakeValue))
    .all<Record<string, unknown>>()
  const colNames = result.results.length > 0 ? Object.keys(result.results[0]) : []
  return {
    cols: colNames.map(name => ({ name })),
    rows: result.results.map(row => colNames.map(name => encodeFakeValue(row[name]))),
    affected_row_count: Number(result.meta.changes ?? 0),
    last_insert_rowid: result.meta.last_row_id === undefined ? null : String(result.meta.last_row_id),
  }
}

async function executeFakeHranaBatch(
  steps: { stmt: FakeHranaStmt }[],
  resolveSql: (stmt: FakeHranaStmt) => string,
): Promise<Record<string, unknown>> {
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
  return {
    type: 'ok',
    response: { type: 'batch', result: { step_results: stepResults, step_errors: stepErrors } },
  }
}

async function handleHranaPipeline(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const rawBody =
    input instanceof Request && init?.body === undefined ? await input.clone().text() : String(init?.body ?? '{}')
  const body = JSON.parse(rawBody) as HranaPipelineBody
  const sqlCache = new Map<number, string>()
  const resolveSql = (stmt: FakeHranaStmt): string =>
    stmt.sql !== undefined ? stmt.sql : (sqlCache.get(stmt.sql_id ?? -1) ?? '')
  const results: Record<string, unknown>[] = []
  try {
    for (const item of body.requests) {
      if (item.type === 'store_sql') {
        sqlCache.set(item.sql_id, item.sql)
        results.push({ type: 'ok', response: { type: 'store_sql' } })
      } else if (item.type === 'execute') {
        const result = await runOnWorkerD1(resolveSql(item.stmt), item.stmt.args)
        results.push({ type: 'ok', response: { type: 'execute', result } })
      } else if (item.type === 'batch') {
        results.push(await executeFakeHranaBatch(item.batch.steps, resolveSql))
      } else if (item.type === 'close') {
        results.push({ type: 'ok', response: { type: 'close' } })
      } else {
        throw new Error(`Unexpected Hrana request type: ${String((item as { type?: unknown }).type)}`)
      }
    }
    return Response.json({ results })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Response.json({
      results: [
        { type: 'error', error: { message } },
        { type: 'ok', response: { type: 'close' } },
      ],
    })
  }
}

function mockExternalServices() {
  const calls: { url: string; method: string; headers: Headers }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = resolveRequestUrl(input)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    calls.push({ url, method, headers })

    if (url === `${libsqlBaseUrl}/v2` || url === `${libsqlBaseUrl}/v3`) {
      return new Response('v2', { status: 200 })
    }
    if (url === `${libsqlBaseUrl}/v2/pipeline`) {
      if (headers.get('authorization') !== `Bearer ${libsqlAuthToken}`) {
        return new Response('Unauthorized', { status: 401 })
      }
      return handleHranaPipeline(input, init)
    }
    if (url === `${qdrantBaseUrl}/collections`) {
      if (headers.get('api-key') !== qdrantApiKey) {
        return new Response('Unauthorized', { status: 401 })
      }
      return Response.json({ result: { collections: [{ name: 'bookmarks' }] }, status: 'ok' })
    }
    if (url.startsWith(`${s3Endpoint}/litekeep-test`)) {
      return new Response(
        '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>',
        { status: 200, headers: { 'Content-Type': 'application/xml' } },
      )
    }
    throw new Error(`Unexpected external fetch: ${method} ${url}`)
  })
  return calls
}

async function seedBookmarkFtsRow(bookmarkId: string, userId: string): Promise<void> {
  await workerEnv.DB.prepare(
    `INSERT INTO bookmarks_fts (bookmarkId, userId, url, title, description, note, summary, content, author, publisher, tags)
     VALUES (?, ?, '', 'LibSQL Test', '', '', '', 'external backend', '', '', '')`,
  )
    .bind(bookmarkId, userId)
    .run()
}

async function countFtsRows(bookmarkId: string): Promise<number> {
  const row = await workerEnv.DB.prepare('SELECT COUNT(*) AS total FROM bookmarks_fts WHERE bookmarkId = ?')
    .bind(bookmarkId)
    .first<{ total: number }>()
  return Number(row?.total ?? 0)
}

describe('external provider wiring and internal queue route', () => {
  beforeEach(async () => {
    await resetWorkerTestState()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serves auth and reports external backends in /api/v1/admin/connections with DB undefined', async () => {
    const calls = mockExternalServices()
    const app = createApp({ enableLogging: false })

    const signUpRes = await app.request(
      'http://localhost:8787/api/auth/sign-up/email',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:8787',
        },
        body: JSON.stringify({
          name: 'Admin',
          email: 'admin@example.com',
          password: 'password1234',
        }),
      },
      baseExternalEnv,
    )
    expect(signUpRes.status).toBe(200)
    const cookie = signUpRes.headers.get('set-cookie')?.split(';', 1)[0] ?? ''

    const connectionsRes = await app.request(
      'http://localhost:8787/api/v1/admin/connections',
      { headers: { Cookie: cookie } },
      baseExternalEnv,
    )
    expect(connectionsRes.status).toBe(200)
    const connections = await connectionsRes.json<{
      searchEngine: { configured: boolean; connected: boolean; pluginName?: string }
      storage: { configured: boolean; connected: boolean; pluginName?: string }
      queue: { configured: boolean; connected: boolean; pluginName?: string }
      vectorStore: { configured: boolean; connected: boolean; pluginName?: string }
    }>()

    expect(connections.searchEngine).toEqual({
      configured: true,
      connected: true,
      pluginName: 'Turso / libSQL FTS5',
    })
    expect(connections.storage).toEqual({
      configured: true,
      connected: true,
      pluginName: 'S3',
    })
    expect(connections.queue).toEqual({
      configured: true,
      connected: true,
      pluginName: 'HTTP Queue',
    })
    expect(connections.vectorStore).toEqual({
      configured: true,
      connected: true,
      pluginName: 'Qdrant',
    })
    expect(calls.some(call => call.url === `${libsqlBaseUrl}/v2/pipeline`)).toBe(true)
    expect(calls.some(call => call.url === `${qdrantBaseUrl}/collections`)).toBe(true)
  })

  it('excludes /api/internal/queue from the OpenAPI document', () => {
    const doc = getOpenApiDocument()
    expect(Object.keys(doc.paths).some(path => path.includes('internal/queue'))).toBe(false)
  })

  it('guards /api/internal/queue before session middleware and rejects bad requests', async () => {
    const createDbSpy = vi.fn(() => {
      throw new Error('createDb must not be called for rejected queue webhook requests')
    })
    const app = createApp({ createDb: createDbSpy, enableLogging: false })

    const unconfiguredRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
      { ...baseExternalEnv, QUEUE_WEBHOOK_SECRET: undefined, QUEUE_AUTH_TOKEN: undefined, LIBSQL_URL: undefined },
    )
    expect(unconfiguredRes.status).toBe(503)

    const badSecretRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-queue-webhook-secret': 'wrong-secret',
        },
        body: JSON.stringify({}),
      },
      { ...baseExternalEnv, LIBSQL_URL: undefined },
    )
    expect(badSecretRes.status).toBe(401)

    const invalidJsonRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-queue-webhook-secret': queueWebhookSecret,
        },
        body: '{not-json',
      },
      { ...baseExternalEnv, LIBSQL_URL: undefined },
    )
    expect(invalidJsonRes.status).toBe(400)

    const invalidEnvelopeRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-queue-webhook-secret': queueWebhookSecret,
        },
        body: JSON.stringify({ queue: 'unknown_queue', payload: {} }),
      },
      { ...baseExternalEnv, LIBSQL_URL: undefined },
    )
    expect(invalidEnvelopeRes.status).toBe(400)
    expect(createDbSpy).not.toHaveBeenCalled()
  })

  it('dispatches searching_indexing delete and admin_maintenance_queue via /api/internal/queue', async () => {
    const calls = mockExternalServices()
    const app = createApp({ enableLogging: false })

    await seedBookmarkFtsRow('bm-delete-1', 'user-1')
    expect(await countFtsRows('bm-delete-1')).toBe(1)

    const deleteRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-queue-webhook-secret': queueWebhookSecret,
        },
        body: JSON.stringify({
          queue: 'searching_indexing',
          payload: { type: 'delete', bookmarkId: 'bm-delete-1', userId: 'user-1' },
        }),
      },
      baseExternalEnv,
    )
    expect(deleteRes.status).toBe(200)
    expect(await deleteRes.json()).toEqual({ ok: true })
    expect(await countFtsRows('bm-delete-1')).toBe(0)

    const maintenanceRes = await app.request(
      'http://localhost:8787/api/internal/queue',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${queueAuthToken}`,
        },
        body: JSON.stringify({
          messages: [
            {
              body: {
                queue: 'admin_maintenance_queue',
                payload: {
                  type: 'tidy_assets',
                  args: { cleanDanglingAssets: false, syncAssetMetadata: false },
                },
              },
              attempts: 1,
            },
          ],
        }),
      },
      { ...baseExternalEnv, QUEUE_WEBHOOK_SECRET: undefined, QUEUE_AUTH_TOKEN: queueAuthToken },
    )
    expect(maintenanceRes.status).toBe(200)
    expect(await maintenanceRes.json()).toEqual({ ok: true })
    expect(calls.some(call => call.url.startsWith(`${s3Endpoint}/litekeep-test`))).toBe(true)
  })

  it('excludes /api/internal/cron from OpenAPI, guards auth before DB, and runs scheduled modes', async () => {
    const doc = getOpenApiDocument()
    expect(Object.keys(doc.paths).some(path => path.includes('internal/cron'))).toBe(false)

    const createDbSpy = vi.fn(() => {
      throw new Error('createDb must not be called for rejected cron requests')
    })
    const guardedApp = createApp({ createDb: createDbSpy, enableLogging: false })
    const cronSecret = 'cron-test-secret-0123456789'

    const unconfiguredRes = await guardedApp.request(
      'http://localhost:8787/api/internal/cron',
      { method: 'GET' },
      { ...baseExternalEnv, CRON_SECRET: undefined, LIBSQL_URL: undefined },
    )
    expect(unconfiguredRes.status).toBe(503)

    const unauthorizedRes = await guardedApp.request(
      'http://localhost:8787/api/internal/cron',
      { method: 'GET', headers: { Authorization: 'Bearer wrong-secret' } },
      { ...baseExternalEnv, CRON_SECRET: cronSecret, LIBSQL_URL: undefined },
    )
    expect(unauthorizedRes.status).toBe(401)

    const invalidJobRes = await guardedApp.request(
      'http://localhost:8787/api/internal/cron?job=weekly',
      { method: 'GET', headers: { Authorization: `Bearer ${cronSecret}` } },
      { ...baseExternalEnv, CRON_SECRET: cronSecret, LIBSQL_URL: undefined },
    )
    expect(invalidJobRes.status).toBe(400)
    expect(createDbSpy).not.toHaveBeenCalled()

    mockExternalServices()
    const app = createApp({ enableLogging: false })

    const allRes = await app.request(
      'http://localhost:8787/api/internal/cron',
      { method: 'GET', headers: { Authorization: `Bearer ${cronSecret}` } },
      { ...baseExternalEnv, CRON_SECRET: cronSecret },
    )
    expect(allRes.status).toBe(200)
    expect(await allRes.json()).toEqual({
      ok: true,
      job: 'all',
      scheduledBackups: 0,
      archivedImports: 0,
      importProcessed: 0,
      importReset: 0,
      scheduledFeeds: 0,
    })

    const dailyRes = await app.request(
      'http://localhost:8787/api/internal/cron?job=daily',
      { method: 'POST', headers: { 'x-cron-secret': cronSecret } },
      { ...baseExternalEnv, CRON_SECRET: cronSecret },
    )
    expect(dailyRes.status).toBe(200)
    expect(await dailyRes.json()).toEqual({
      ok: true,
      job: 'daily',
      scheduledBackups: 0,
      archivedImports: 0,
    })

    const hourlyRes = await app.request(
      'http://localhost:8787/api/internal/cron?job=hourly',
      { method: 'GET', headers: { Authorization: `Bearer ${cronSecret}` } },
      { ...baseExternalEnv, CRON_SECRET: cronSecret },
    )
    expect(hourlyRes.status).toBe(200)
    expect(await hourlyRes.json()).toEqual({
      ok: true,
      job: 'hourly',
      importProcessed: 0,
      importReset: 0,
      scheduledFeeds: 0,
    })
  })
})
