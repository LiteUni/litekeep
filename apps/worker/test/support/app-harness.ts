import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv, QueueBinding } from '@liteuni/litekeep-shared/config'
import { createDb } from '@liteuni/litekeep-db'
import { env as workerEnv } from 'cloudflare:workers'
import { vi } from 'vitest'
import { createApp } from '../../src/app'

interface RecordedQueueMessage {
  body: unknown
  delaySeconds?: number
}

export interface TestHarness {
  app: ReturnType<typeof createApp>
  db: DB
  env: LitekeepEnv & {
    DB: D1Database
    ASSETS_BUCKET: R2Bucket
    QUEUE: QueueBinding
  }
  queueMessages: RecordedQueueMessage[]
  request: (path: string, init?: RequestInit, envOverrides?: Partial<LitekeepEnv>) => Promise<Response>
}

export async function resetWorkerTestState(): Promise<void> {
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
      await workerEnv.ASSETS_BUCKET.delete(listed.objects.map(obj => obj.key))
    }
    if (!listed.truncated || listed.cursor === undefined) {
      break
    }
    cursor = listed.cursor
  }
}

export function createTestHarness(
  overrides: Partial<Omit<LitekeepEnv, 'DB' | 'ASSETS_BUCKET' | 'QUEUE'>> = {},
): TestHarness {
  const queueMessages: RecordedQueueMessage[] = []
  const queue: QueueBinding = {
    send: vi.fn(async (body: unknown, options?: { delaySeconds?: number }) => {
      queueMessages.push({ body, delaySeconds: options?.delaySeconds })
    }),
    sendBatch: vi.fn(async (messages: Iterable<{ body: unknown; delaySeconds?: number }>) => {
      for (const message of messages) {
        queueMessages.push({ body: message.body, delaySeconds: message.delaySeconds })
      }
    }),
  }

  const assetsBinding = {
    fetch: vi.fn(
      async () =>
        new Response('<html><body>SPA Shell</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    ),
  }

  const testEnv: TestHarness['env'] = {
    ASSETS: assetsBinding,
    BETTER_AUTH_SECRET: 'test-secret-0123456789abcdef0123456789',
    PUBLIC_URL: 'http://localhost:8787',
    API_URL: 'http://localhost:8787',
    ...overrides,
    DB: workerEnv.DB,
    ASSETS_BUCKET: workerEnv.ASSETS_BUCKET,
    QUEUE: queue,
  }

  const app = createApp({ enableLogging: false })
  const db = createDb(testEnv.DB)

  return {
    app,
    db,
    env: testEnv,
    queueMessages,
    async request(path: string, init: RequestInit = {}, envOverrides: Partial<LitekeepEnv> = {}) {
      const url = path.startsWith('http') ? path : `http://localhost:8787${path}`
      return app.request(url, init, { ...testEnv, ...envOverrides })
    },
  }
}

export async function signUpAndCreateApiKey(
  harness: TestHarness,
  input: { name: string; email: string; password: string },
) {
  const signUpRes = await harness.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:8787',
    },
    body: JSON.stringify(input),
  })
  if (!signUpRes.ok) {
    throw new Error(`Sign up failed (${signUpRes.status}): ${await signUpRes.text()}`)
  }
  const cookie = signUpRes.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
  const signUpBody = await signUpRes.json<{ user: { id: string; email: string; name: string; role: string } }>()

  const keyRes = await harness.request('/api/v1/api-keys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
    },
    body: JSON.stringify({ name: 'test-key' }),
  })
  if (!keyRes.ok) {
    throw new Error(`API key creation failed (${keyRes.status}): ${await keyRes.text()}`)
  }
  const keyBody = await keyRes.json<{ id: string; key: string }>()
  return { user: signUpBody.user, cookie, apiKey: keyBody.key, apiKeyId: keyBody.id }
}
