import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { initEventLogger, parseQueueEnvelope } from '@liteuni/litekeep-core'
import { createDb } from '@liteuni/litekeep-db'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { runAdminMaintenanceJob } from './admin-maintenance/worker'
import { runAssetPreprocessingJob } from './asset-preprocessing/worker'
import { runBackupJob } from './backup/worker'
import { runCrawlerJob } from './crawler/worker'
import { runEmbeddingsJob } from './embeddings/worker'
import { runFeedJob } from './feed/worker'
import { processImportStagingBatch } from './import/worker'
import { runInferenceJob } from './inference/worker'
import { runRuleEngineJob } from './rule-engine/worker'
import { runSearchIndexingJob } from './search/worker'
import { runVideoJob } from './video/worker'
import { runWebhookJob } from './webhook/worker'

const defaultMaxRetries = 5

/** Dispatches a validated QueueEnvelope to the matching serverless job handler */
export async function dispatchQueueEnvelope(
  env: LitekeepEnv,
  rawEnvelope: unknown,
  options: { attempt?: number; maxRetries?: number } = {},
): Promise<void> {
  const envelope = parseQueueEnvelope(rawEnvelope)
  const db = createDb(env)
  const attempt = options.attempt ?? 0
  const maxRetries = options.maxRetries ?? defaultMaxRetries

  switch (envelope.queue) {
    case 'link_crawler_queue':
    case 'low_priority_crawler_queue':
      await runCrawlerJob(env, db, envelope.payload, { attempt, maxRetries })
      return
    case 'openai_queue':
      await runInferenceJob(env, db, envelope.payload, { attempt, maxRetries })
      return
    case 'embeddings_queue':
      await runEmbeddingsJob(env, db, envelope.payload, { attempt, maxRetries })
      return
    case 'searching_indexing':
      await runSearchIndexingJob(env, db, envelope.payload)
      return
    case 'admin_maintenance_queue':
      await runAdminMaintenanceJob(env, db, envelope.payload)
      return
    case 'video_worker_queue':
      await runVideoJob(env, db, envelope.payload)
      return
    case 'feed_queue':
      await runFeedJob(env, db, envelope.payload)
      return
    case 'asset_preprocessing_queue':
      await runAssetPreprocessingJob(env, db, envelope.payload, { attempt, maxRetries })
      return
    case 'webhook_queue':
      await runWebhookJob(env, db, envelope.payload)
      return
    case 'rule_engine_queue':
      await runRuleEngineJob(env, db, envelope.payload)
      return
    case 'backup_queue':
      await runBackupJob(env, db, envelope.payload)
      return
    case 'import_batch_queue':
      await processImportStagingBatch(env, db)
  }
}

export interface QueueMessageLike {
  readonly id: string
  readonly body: unknown
  readonly attempts: number
  ack: () => void
  retry: () => void
}

export interface QueueMessageBatch {
  readonly messages: readonly QueueMessageLike[]
}

export async function handleQueueBatch(batch: QueueMessageBatch, env: LitekeepEnv): Promise<void> {
  logger.setLevel(getServerConfig(env).logLevel)
  await initEventLogger('worker', env)

  for (const message of batch.messages) {
    try {
      await dispatchQueueEnvelope(env, message.body, {
        attempt: Math.max(0, message.attempts - 1),
        maxRetries: defaultMaxRetries,
      })
      message.ack()
    } catch (error) {
      logger.error(
        `[queue] Failed message ${message.id} (attempt ${message.attempts}): ${error instanceof Error ? error.message : String(error)}`,
      )
      message.retry()
    }
  }
}
