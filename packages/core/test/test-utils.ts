import type { AuthedContext, ContextUser, RequestAuth, RequestContext } from '../src/context/index'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { createDb } from '@liteuni/litekeep-db'
import { users as usersTable } from '@liteuni/litekeep-db/schema'
import { env as workerEnv } from 'cloudflare:workers'
import { vi } from 'vitest'
import { createRequestContext } from '../src/context/index'
import { User } from '../src/services/users'
import { testQueueMocks } from './setup-queues'

export function getTestQueueMocks() {
  return testQueueMocks
}

export function resetTestQueueMocks(): void {
  const queueList = [
    testQueueMocks.LinkCrawlerQueue,
    testQueueMocks.LowPriorityCrawlerQueue,
    testQueueMocks.OpenAIQueue,
    testQueueMocks.SearchIndexingQueue,
    testQueueMocks.VideoWorkerQueue,
    testQueueMocks.FeedQueue,
    testQueueMocks.AssetPreprocessingQueue,
    testQueueMocks.RuleEngineQueue,
    testQueueMocks.WebhookQueue,
    testQueueMocks.EmbeddingsQueue,
    testQueueMocks.BackupQueue,
    testQueueMocks.AdminMaintenanceQueue,
    testQueueMocks.ImportBatchQueue,
  ]
  for (const q of queueList) {
    q.enqueue.mockClear()
    q.stats.mockClear()
  }
  testQueueMocks.triggerSearchReindex.mockClear()
}

export type TestDB = DB
export type TestEnv = LitekeepEnv & {
  DB: D1Database
  ASSETS_BUCKET: R2Bucket
  QUEUE: Queue
}

export function createTestQueueSpy() {
  return {
    send: vi.fn(async (_body: unknown, _options?: { delaySeconds?: number }) => {}),
    sendBatch: vi.fn(async (_messages: Iterable<{ body: unknown; delaySeconds?: number }>) => {}),
  }
}

export function createTestEnv(overrides: Partial<LitekeepEnv> = {}): TestEnv {
  return {
    DB: workerEnv.DB,
    ASSETS_BUCKET: workerEnv.ASSETS_BUCKET,
    QUEUE: workerEnv.QUEUE,
    BETTER_AUTH_SECRET: 'test-secret-0123456789abcdef0123456789',
    PUBLIC_URL: 'http://localhost:8787',
    API_URL: 'http://localhost:8787',
    ...overrides,
  } as TestEnv
}

export async function resetTestDB(): Promise<void> {
  await workerEnv.DB.batch([
    workerEnv.DB.prepare('DELETE FROM bookmarks_fts'),
    workerEnv.DB.prepare('DELETE FROM invites'),
    workerEnv.DB.prepare('DELETE FROM verificationToken'),
    workerEnv.DB.prepare('DELETE FROM config'),
    workerEnv.DB.prepare('DELETE FROM user'),
  ])
  let cursor: string | undefined
  for (;;) {
    const listed = await workerEnv.ASSETS_BUCKET.list({ cursor, limit: 1000 })
    if (listed.objects.length > 0) {
      await workerEnv.ASSETS_BUCKET.delete(listed.objects.map(o => o.key))
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}

export function getTestDB(): TestDB {
  return createDb(workerEnv.DB)
}

export type SeededUser = typeof usersTable.$inferSelect

async function seedUsers(db: TestDB): Promise<SeededUser[]> {
  return db
    .insert(usersTable)
    .values([
      {
        name: 'Test User 1',
        email: 'test@test.com',
      },
      {
        name: 'Test User 2',
        email: 'test2@test.com',
      },
      {
        name: 'Test User 3',
        email: 'test3@test.com',
      },
    ])
    .returning()
}

export async function createTestUser(
  db: TestDB,
  input: {
    name: string
    email: string
    password?: string
    role?: 'user' | 'admin'
  },
  env: LitekeepEnv = createTestEnv(),
) {
  const user = await User.createRaw(db, input, env)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  }
}

export function buildTestContext(
  db: TestDB,
  user: ContextUser,
  auth?: RequestAuth,
  ip?: string | null,
  env?: LitekeepEnv,
): AuthedContext
export function buildTestContext(
  db: TestDB,
  user: null,
  auth?: RequestAuth,
  ip?: string | null,
  env?: LitekeepEnv,
): RequestContext
export function buildTestContext(
  db: TestDB,
  user: ContextUser | null,
  auth: RequestAuth = user ? { type: 'internal' } : null,
  ip: string | null = null,
  env: LitekeepEnv = createTestEnv(),
): RequestContext | AuthedContext {
  return createRequestContext({ db, env, user, auth, ip })
}

export interface CustomTestContext {
  db: TestDB
  env: TestEnv
  users: SeededUser[]
  ctxFor: (userOrIdx: ContextUser | number, auth?: RequestAuth) => AuthedContext
  unauthedCtx: () => RequestContext
}

export function defaultBeforeEach(seedDb = true) {
  return async (ctx: CustomTestContext) => {
    resetTestQueueMocks()
    await resetTestDB()
    const testEnv = createTestEnv()
    const db = createDb(testEnv.DB)
    const users = seedDb ? await seedUsers(db) : []
    ctx.db = db
    ctx.env = testEnv
    ctx.users = users
    ctx.ctxFor = (userOrIdx: ContextUser | number, auth: RequestAuth = { type: 'internal' }) => {
      const targetUser = typeof userOrIdx === 'number' ? users[userOrIdx] : userOrIdx
      return buildTestContext(
        db,
        {
          id: targetUser.id,
          name: targetUser.name,
          email: targetUser.email,
          role: targetUser.role,
        },
        auth,
        null,
        ctx.env,
      )
    }
    ctx.unauthedCtx = () => buildTestContext(db, null, null, null, ctx.env)
  }
}
