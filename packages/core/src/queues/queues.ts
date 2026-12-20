import type { EnqueueOptions, Queue, QueueClient, QueueOptions } from '@liteuni/litekeep-shared/queueing'
import { getQueueClient } from '@liteuni/litekeep-shared/queueing'
import { zRuleEngineEventSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { zWebhookEventSchema } from '@liteuni/litekeep-shared/schemas/webhooks'
import { z } from 'zod'
import { loadAllPlugins } from '../storage/plugins'

export const queuePriority = {
  low: 50,
  default: 0,
} as const
export type QueuePriority = (typeof queuePriority)[keyof typeof queuePriority]

let clientPromise: Promise<QueueClient> | null = null

async function getClient(): Promise<QueueClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      await loadAllPlugins()
      return getQueueClient()
    })()
  }
  return clientPromise
}

function createDeferredQueue<T>(name: string, options: QueueOptions): Queue<T> {
  let queuePromise: Promise<Queue<T>> | null = null

  const ensureQueue = async (): Promise<Queue<T>> => {
    if (!queuePromise) {
      queuePromise = (async () => {
        const client = await getClient()
        return client.createQueue<T>(name, options)
      })()
    }
    return queuePromise
  }

  return {
    opts: options,
    name: () => name,
    ensureInit: async () => {
      await ensureQueue()
    },
    async enqueue(payload: T, opts?: EnqueueOptions) {
      return (await ensureQueue()).enqueue(payload, opts)
    },
    async stats() {
      return (await ensureQueue()).stats()
    },
    async cancelAllNonRunning() {
      const q = await ensureQueue()
      return q.cancelAllNonRunning?.() ?? 0
    },
  }
}

export async function prepareQueue(): Promise<void> {
  const client = await getClient()
  await client.prepare()
}

export async function startQueue(): Promise<void> {
  const client = await getClient()
  await client.start()
}

export const zCrawlLinkRequestSchema = z.object({
  bookmarkId: z.string(),
  runInference: z.boolean().optional(),
  archiveFullPage: z.boolean().optional().default(false),
  storePdf: z.boolean().optional().default(false),
  offlineCopiesOnly: z.boolean().optional().default(false),
})
export type ZCrawlLinkRequest = z.input<typeof zCrawlLinkRequestSchema>

export const LinkCrawlerQueue = createDeferredQueue<ZCrawlLinkRequest>('link_crawler_queue', {
  defaultJobArgs: { numRetries: 5 },
  keepFailedJobs: false,
})

export const LowPriorityCrawlerQueue = createDeferredQueue<ZCrawlLinkRequest>('low_priority_crawler_queue', {
  defaultJobArgs: { numRetries: 5 },
  keepFailedJobs: false,
})

export function buildCrawlIdempotencyKey(payload: ZCrawlLinkRequest): string {
  const canonical = zCrawlLinkRequestSchema.parse(payload)
  return `crawl:${JSON.stringify(canonical, Object.keys(canonical).sort())}`
}

export const zOpenAIRequestSchema = z.object({
  bookmarkId: z.string(),
  type: z.enum(['summarize', 'tag']).default('tag'),
  embedding: z.array(z.number()).optional(),
})
export type ZOpenAIRequest = z.infer<typeof zOpenAIRequestSchema>

export const OpenAIQueue = createDeferredQueue<ZOpenAIRequest>('openai_queue', {
  defaultJobArgs: { numRetries: 3 },
  keepFailedJobs: false,
})

export const zEmbeddingsRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('embed'),
    bookmarkId: z.string(),
    force: z.boolean().optional(),
    runTaggingOnComplete: z.boolean().optional().default(true),
  }),
  z.object({
    type: z.literal('index'),
    bookmarkId: z.string(),
    userId: z.string(),
    embedding: z.array(z.number()),
  }),
  z.object({
    type: z.literal('delete'),
    bookmarkId: z.string(),
    userId: z.string().optional(),
  }),
  z.object({
    type: z.literal('delete_user'),
    userId: z.string(),
  }),
])
export type ZEmbeddingsRequest = z.infer<typeof zEmbeddingsRequestSchema>

export const EmbeddingsQueue = createDeferredQueue<ZEmbeddingsRequest>('embeddings_queue', {
  defaultJobArgs: { numRetries: 3 },
  keepFailedJobs: false,
})

export const zSearchIndexingRequestSchema = z.union([
  z.object({
    bookmarkId: z.string(),
    type: z.enum(['index', 'delete']),
    userId: z.string().optional(),
  }),
  z.object({
    userId: z.string(),
    type: z.literal('delete_user'),
  }),
])
export type ZSearchIndexingRequest = z.infer<typeof zSearchIndexingRequestSchema>

export const SearchIndexingQueue = createDeferredQueue<ZSearchIndexingRequest>('searching_indexing', {
  defaultJobArgs: { numRetries: 5 },
  keepFailedJobs: false,
})

export const zTidyAssetsRequestSchema = z.object({
  cleanDanglingAssets: z.boolean().optional().default(false),
  syncAssetMetadata: z.boolean().optional().default(false),
})
export type ZTidyAssetsRequest = z.infer<typeof zTidyAssetsRequestSchema>

const zTidyAssetsTaskSchema = z.object({
  type: z.literal('tidy_assets'),
  args: zTidyAssetsRequestSchema,
})

const zMigrateLargeLinkHtmlTaskSchema = z.object({
  type: z.literal('migrate_large_link_html'),
})

const zPurgeBookmarksOverQuotaTaskSchema = z.object({
  type: z.literal('purge_bookmarks_over_quota'),
  args: z.object({
    userId: z.string(),
  }),
})

export const zSystemAdminMaintenanceTaskSchema = z.discriminatedUnion('type', [
  zTidyAssetsTaskSchema,
  zMigrateLargeLinkHtmlTaskSchema,
])

export const zAdminMaintenanceTaskSchema = z.discriminatedUnion('type', [
  zTidyAssetsTaskSchema,
  zMigrateLargeLinkHtmlTaskSchema,
  zPurgeBookmarksOverQuotaTaskSchema,
])

export type ZAdminMaintenanceTask = z.infer<typeof zAdminMaintenanceTaskSchema>
export type ZAdminMaintenanceTaskType = ZAdminMaintenanceTask['type']
export type ZAdminMaintenanceTidyAssetsTask = Extract<ZAdminMaintenanceTask, { type: 'tidy_assets' }>
export type ZAdminMaintenanceMigrateLargeLinkHtmlTask = Extract<
  ZAdminMaintenanceTask,
  { type: 'migrate_large_link_html' }
>
export type ZAdminMaintenancePurgeBookmarksOverQuotaTask = Extract<
  ZAdminMaintenanceTask,
  { type: 'purge_bookmarks_over_quota' }
>

export const AdminMaintenanceQueue = createDeferredQueue<ZAdminMaintenanceTask>('admin_maintenance_queue', {
  defaultJobArgs: { numRetries: 1 },
  keepFailedJobs: false,
})

export async function triggerSearchReindex(
  bookmarkId: string,
  opts?: Omit<EnqueueOptions, 'idempotencyKey'>,
): Promise<void> {
  await SearchIndexingQueue.enqueue({ bookmarkId, type: 'index' }, { ...opts, idempotencyKey: `index:${bookmarkId}` })
}

export const zvideoRequestSchema = z.object({
  bookmarkId: z.string(),
  url: z.string(),
  onDemand: z.boolean().optional(),
})
export type ZVideoRequest = z.infer<typeof zvideoRequestSchema>

export const VideoWorkerQueue = createDeferredQueue<ZVideoRequest>('video_queue', {
  defaultJobArgs: { numRetries: 5 },
  keepFailedJobs: false,
})

export const zFeedRequestSchema = z.object({
  feedId: z.string(),
})
export type ZFeedRequestSchema = z.infer<typeof zFeedRequestSchema>

export const FeedQueue = createDeferredQueue<ZFeedRequestSchema>('feed_queue', {
  defaultJobArgs: { numRetries: 1 },
  keepFailedJobs: false,
})

export const zAssetPreprocessingRequestSchema = z.object({
  bookmarkId: z.string(),
  fixMode: z.boolean().optional().default(false),
})
export type AssetPreprocessingRequest = z.infer<typeof zAssetPreprocessingRequestSchema>

export const AssetPreprocessingQueue = createDeferredQueue<AssetPreprocessingRequest>('asset_preprocessing_queue', {
  defaultJobArgs: { numRetries: 2 },
  keepFailedJobs: false,
})

export const zWebhookRequestSchema = z.object({
  bookmarkId: z.string(),
  operation: zWebhookEventSchema,
  userId: z.string().optional(),
})
export type ZWebhookRequest = z.infer<typeof zWebhookRequestSchema>

export const WebhookQueue = createDeferredQueue<ZWebhookRequest>('webhook_queue', {
  defaultJobArgs: { numRetries: 3 },
  keepFailedJobs: false,
})

export const zRuleEngineRequestSchema = z.object({
  bookmarkId: z.string(),
  events: z.array(zRuleEngineEventSchema),
})
export type ZRuleEngineRequest = z.infer<typeof zRuleEngineRequestSchema>

export const RuleEngineQueue = createDeferredQueue<ZRuleEngineRequest>('rule_engine_queue', {
  defaultJobArgs: { numRetries: 3 },
  keepFailedJobs: false,
})

export const zBackupRequestSchema = z.object({
  userId: z.string(),
  backupId: z.string().optional(),
})
export type ZBackupRequest = z.infer<typeof zBackupRequestSchema>

export const BackupQueue = createDeferredQueue<ZBackupRequest>('backup_queue', {
  defaultJobArgs: { numRetries: 2 },
  keepFailedJobs: false,
})
