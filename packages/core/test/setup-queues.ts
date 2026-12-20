import { vi } from 'vitest'

const queueMocks = vi.hoisted(() => {
  // Prevent @liteuni/litekeep-db from opening a stray ./db.db at module evaluation
  ;(globalThis as { __litekeepSqlite?: unknown }).__litekeepSqlite ??= {}
  const emptyStats = {
    pending: 0,
    pending_oldest_job_created_at: null,
    failed: 0,
    running: 0,
  }
  const makeQueueMock = (queueName: string) => ({
    opts: {},
    name: () => queueName,
    ensureInit: vi.fn(async () => {}),
    enqueue: vi.fn(
      async (_payload: { bookmarkId?: string; [key: string]: unknown }, _opts?: unknown) =>
        undefined as string | undefined,
    ),
    stats: vi.fn(async () => emptyStats),
    cancelAllNonRunning: vi.fn(async () => 0),
  })

  return {
    LinkCrawlerQueue: makeQueueMock('link_crawler_queue'),
    LowPriorityCrawlerQueue: makeQueueMock('low_priority_crawler_queue'),
    OpenAIQueue: makeQueueMock('openai_queue'),
    SearchIndexingQueue: makeQueueMock('search_indexing_queue'),
    VideoWorkerQueue: makeQueueMock('video_worker_queue'),
    FeedQueue: makeQueueMock('feed_queue'),
    AssetPreprocessingQueue: makeQueueMock('asset_preprocessing_queue'),
    RuleEngineQueue: makeQueueMock('rule_engine_queue'),
    WebhookQueue: makeQueueMock('webhook_queue'),
    EmbeddingsQueue: makeQueueMock('embeddings_queue'),
    BackupQueue: makeQueueMock('backup_queue'),
    AdminMaintenanceQueue: makeQueueMock('admin_maintenance_queue'),
    prepareQueue: vi.fn(async () => {}),
    startQueue: vi.fn(async () => {}),
    triggerSearchReindex: vi.fn(async (_bookmarkId: string, _opts?: unknown) => {}),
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
