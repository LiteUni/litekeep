import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeAll, vi } from 'vitest'

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
})

const queueMocks = vi.hoisted(() => {
  const emptyStats = {
    pending: 0,
    pending_retry: 0,
    running: 0,
    failed: 0,
  }
  const makeQueueMock = (queueName: string) => ({
    name: () => queueName,
    enqueue: vi.fn(
      async (_env: unknown, _payload: { bookmarkId?: string; [key: string]: unknown }, _opts?: unknown) => {},
    ),
    stats: vi.fn(async () => emptyStats),
  })

  return {
    LinkCrawlerQueue: makeQueueMock('link_crawler_queue'),
    LowPriorityCrawlerQueue: makeQueueMock('low_priority_crawler_queue'),
    OpenAIQueue: makeQueueMock('openai_queue'),
    SearchIndexingQueue: makeQueueMock('searching_indexing'),
    VideoWorkerQueue: makeQueueMock('video_worker_queue'),
    FeedQueue: makeQueueMock('feed_queue'),
    AssetPreprocessingQueue: makeQueueMock('asset_preprocessing_queue'),
    RuleEngineQueue: makeQueueMock('rule_engine_queue'),
    WebhookQueue: makeQueueMock('webhook_queue'),
    EmbeddingsQueue: makeQueueMock('embeddings_queue'),
    BackupQueue: makeQueueMock('backup_queue'),
    AdminMaintenanceQueue: makeQueueMock('admin_maintenance_queue'),
    ImportBatchQueue: makeQueueMock('import_batch_queue'),
    triggerSearchReindex: vi.fn(async (_env: unknown, _bookmarkId: string, _opts?: unknown) => {}),
  }
})

vi.mock('../src/queues/queues', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/queues/queues')>()
  return {
    ...actual,
    ...queueMocks,
  }
})

export const testQueueMocks = queueMocks
