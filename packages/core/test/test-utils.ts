import type { AuthedContext, ContextUser, RequestAuth, RequestContext } from '../src/context/index'
import type { DB } from '@liteuni/litekeep-db'
import { getInMemoryDB } from '@liteuni/litekeep-db'
import { users as usersTable } from '@liteuni/litekeep-db/schema'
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
  ]
  for (const q of queueList) {
    q.ensureInit.mockClear()
    q.enqueue.mockClear()
    q.stats.mockClear()
    q.cancelAllNonRunning.mockClear()
  }
  testQueueMocks.prepareQueue.mockClear()
  testQueueMocks.startQueue.mockClear()
  testQueueMocks.triggerSearchReindex.mockClear()
}

export type TestDB = DB

function getTestDB(): TestDB {
  return getInMemoryDB(true)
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
) {
  const user = await User.createRaw(db, input)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  }
}

export function buildTestContext(db: TestDB, user: ContextUser, auth?: RequestAuth, ip?: string | null): AuthedContext
export function buildTestContext(db: TestDB, user: null, auth?: RequestAuth, ip?: string | null): RequestContext
export function buildTestContext(
  db: TestDB,
  user: ContextUser | null,
  auth: RequestAuth = user ? { type: 'internal' } : null,
  ip: string | null = null,
): RequestContext | AuthedContext {
  return createRequestContext({ db, user, auth, ip })
}

export interface CustomTestContext {
  db: TestDB
  users: SeededUser[]
  ctxFor: (userOrIdx: ContextUser | number, auth?: RequestAuth) => AuthedContext
  unauthedCtx: () => RequestContext
}

export function defaultBeforeEach(seedDb = true) {
  return async (ctx: CustomTestContext) => {
    resetTestQueueMocks()
    const db = getTestDB()
    const users = seedDb ? await seedUsers(db) : []
    ctx.db = db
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
      )
    }
    ctx.unauthedCtx = () => buildTestContext(db, null, null)
  }
}
