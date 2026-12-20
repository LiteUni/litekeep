import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { EnqueueOptions } from '@liteuni/litekeep-shared/queueing'
import { zRuleEngineEventSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { zWebhookEventSchema } from '@liteuni/litekeep-shared/schemas/webhooks'
import { z } from 'zod'
import { resolveQueue } from './http-queue'

export const maxQueueDelaySeconds = 43_200

export const queuePriority = {
  low: 50,
  default: 0,
} as const
export type QueuePriority = (typeof queuePriority)[keyof typeof queuePriority]

export const zCrawlLinkRequestSchema = z.object({
  bookmarkId: z.string(),
  runInference: z.boolean().optional(),
  archiveFullPage: z.boolean().optional().default(false),
  storePdf: z.boolean().optional().default(false),
  offlineCopiesOnly: z.boolean().optional().default(false),
})
export type ZCrawlLinkRequest = z.input<typeof zCrawlLinkRequestSchema>

export const zOpenAIRequestSchema = z.object({
  bookmarkId: z.string(),
  type: z.enum(['summarize', 'tag']).default('tag'),
  embedding: z.array(z.number()).optional(),
})
export type ZOpenAIRequest = z.infer<typeof zOpenAIRequestSchema>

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

export const zvideoRequestSchema = z.object({
  bookmarkId: z.string(),
  url: z.string(),
  onDemand: z.boolean().optional(),
})
export type ZVideoRequest = z.infer<typeof zvideoRequestSchema>

export const zFeedRequestSchema = z.object({
  feedId: z.string(),
})
export type ZFeedRequestSchema = z.infer<typeof zFeedRequestSchema>

export const zAssetPreprocessingRequestSchema = z.object({
  bookmarkId: z.string(),
  fixMode: z.boolean().optional().default(false),
})
export type AssetPreprocessingRequest = z.infer<typeof zAssetPreprocessingRequestSchema>

export const zWebhookRequestSchema = z.object({
  bookmarkId: z.string(),
  operation: zWebhookEventSchema,
  userId: z.string().optional(),
})
export type ZWebhookRequest = z.infer<typeof zWebhookRequestSchema>

export const zRuleEngineRequestSchema = z.object({
  bookmarkId: z.string(),
  events: z.array(zRuleEngineEventSchema),
})
export type ZRuleEngineRequest = z.infer<typeof zRuleEngineRequestSchema>

export const zBackupRequestSchema = z.object({
  userId: z.string(),
  backupId: z.string().optional(),
})
export type ZBackupRequest = z.infer<typeof zBackupRequestSchema>

export const zImportBatchRequestSchema = z.object({
  importSessionId: z.string().optional(),
})
export type ZImportBatchRequest = z.infer<typeof zImportBatchRequestSchema>

export const zQueueEnvelopeSchema = z.discriminatedUnion('queue', [
  z.object({ queue: z.literal('link_crawler_queue'), payload: zCrawlLinkRequestSchema }),
  z.object({ queue: z.literal('low_priority_crawler_queue'), payload: zCrawlLinkRequestSchema }),
  z.object({ queue: z.literal('openai_queue'), payload: zOpenAIRequestSchema }),
  z.object({ queue: z.literal('embeddings_queue'), payload: zEmbeddingsRequestSchema }),
  z.object({ queue: z.literal('searching_indexing'), payload: zSearchIndexingRequestSchema }),
  z.object({ queue: z.literal('admin_maintenance_queue'), payload: zAdminMaintenanceTaskSchema }),
  z.object({ queue: z.literal('video_worker_queue'), payload: zvideoRequestSchema }),
  z.object({ queue: z.literal('feed_queue'), payload: zFeedRequestSchema }),
  z.object({ queue: z.literal('asset_preprocessing_queue'), payload: zAssetPreprocessingRequestSchema }),
  z.object({ queue: z.literal('webhook_queue'), payload: zWebhookRequestSchema }),
  z.object({ queue: z.literal('rule_engine_queue'), payload: zRuleEngineRequestSchema }),
  z.object({ queue: z.literal('backup_queue'), payload: zBackupRequestSchema }),
  z.object({ queue: z.literal('import_batch_queue'), payload: zImportBatchRequestSchema }),
])

export type QueueEnvelope = z.infer<typeof zQueueEnvelopeSchema>
export type QueueName = QueueEnvelope['queue']

export interface QueueStats {
  pending: number
  pending_retry: number
  running: number
  failed: number
}

export interface LogicalQueue<N extends QueueName, T> {
  readonly name: () => N
  enqueue: (env: LitekeepEnv, payload: T, opts?: EnqueueOptions) => Promise<void>
  stats: () => Promise<QueueStats>
}

export function clampQueueDelaySeconds(delayMs?: number): number | undefined {
  if (delayMs === undefined || delayMs <= 0) {
    return undefined
  }
  return Math.min(Math.ceil(delayMs / 1000), maxQueueDelaySeconds)
}

export function parseQueueEnvelope(raw: unknown): QueueEnvelope {
  return zQueueEnvelopeSchema.parse(raw)
}

export async function sendQueueEnvelope(
  env: LitekeepEnv,
  envelope: { queue: QueueName; payload: unknown },
  opts?: EnqueueOptions,
): Promise<void> {
  const delaySeconds = clampQueueDelaySeconds(opts?.delayMs)
  await resolveQueue(env).send(envelope, delaySeconds !== undefined ? { delaySeconds } : undefined)
}

function createLogicalQueue<N extends QueueName, T>(name: N): LogicalQueue<N, T> {
  return {
    name: () => name,
    async enqueue(env: LitekeepEnv, payload: T, opts?: EnqueueOptions): Promise<void> {
      await sendQueueEnvelope(env, { queue: name, payload }, opts)
    },
    async stats(): Promise<QueueStats> {
      return { pending: 0, pending_retry: 0, running: 0, failed: 0 }
    },
  }
}

export const LinkCrawlerQueue = createLogicalQueue<'link_crawler_queue', ZCrawlLinkRequest>('link_crawler_queue')
export const LowPriorityCrawlerQueue = createLogicalQueue<'low_priority_crawler_queue', ZCrawlLinkRequest>(
  'low_priority_crawler_queue',
)
export const OpenAIQueue = createLogicalQueue<'openai_queue', ZOpenAIRequest>('openai_queue')
export const EmbeddingsQueue = createLogicalQueue<'embeddings_queue', ZEmbeddingsRequest>('embeddings_queue')
export const SearchIndexingQueue = createLogicalQueue<'searching_indexing', ZSearchIndexingRequest>(
  'searching_indexing',
)
export const AdminMaintenanceQueue = createLogicalQueue<'admin_maintenance_queue', ZAdminMaintenanceTask>(
  'admin_maintenance_queue',
)
export const VideoWorkerQueue = createLogicalQueue<'video_worker_queue', ZVideoRequest>('video_worker_queue')
export const FeedQueue = createLogicalQueue<'feed_queue', ZFeedRequestSchema>('feed_queue')
export const AssetPreprocessingQueue = createLogicalQueue<'asset_preprocessing_queue', AssetPreprocessingRequest>(
  'asset_preprocessing_queue',
)
export const WebhookQueue = createLogicalQueue<'webhook_queue', ZWebhookRequest>('webhook_queue')
export const RuleEngineQueue = createLogicalQueue<'rule_engine_queue', ZRuleEngineRequest>('rule_engine_queue')
export const BackupQueue = createLogicalQueue<'backup_queue', ZBackupRequest>('backup_queue')
export const ImportBatchQueue = createLogicalQueue<'import_batch_queue', ZImportBatchRequest>('import_batch_queue')

export function buildCrawlIdempotencyKey(payload: ZCrawlLinkRequest): string {
  const canonical = zCrawlLinkRequestSchema.parse(payload)
  return `crawl:${JSON.stringify(canonical, Object.keys(canonical).sort())}`
}

export async function triggerSearchReindex(
  env: LitekeepEnv,
  bookmarkId: string,
  opts?: Omit<EnqueueOptions, 'idempotencyKey'>,
): Promise<void> {
  await SearchIndexingQueue.enqueue(
    env,
    { bookmarkId, type: 'index' },
    { ...opts, idempotencyKey: `index:${bookmarkId}` },
  )
}
