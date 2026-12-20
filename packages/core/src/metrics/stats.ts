import type { Metric } from '@prometheus-io/client'
import { db } from '@liteuni/litekeep-db'
import { assets, bookmarks, users } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { Counter, Gauge, Histogram, register } from '@prometheus-io/client'
import { count, sql } from 'drizzle-orm'
import {
  AdminMaintenanceQueue,
  AssetPreprocessingQueue,
  BackupQueue,
  EmbeddingsQueue,
  FeedQueue,
  LinkCrawlerQueue,
  LowPriorityCrawlerQueue,
  OpenAIQueue,
  RuleEngineQueue,
  SearchIndexingQueue,
  VideoWorkerQueue,
  WebhookQueue,
} from '../queues/queues'

// Avoid duplicate metric registration across hot reloads in dev mode
function getOrCreateMetric<T extends Metric>(name: string, createFn: () => T): T {
  const existing = register.getSingleMetric(name)
  if (existing) {
    return existing as T
  }
  return createFn()
}

export const queuePendingJobsGauge = getOrCreateMetric(
  'litekeep_queue_jobs',
  () =>
    new Gauge({
      name: 'litekeep_queue_jobs',
      help: 'Current number of jobs in each queue',
      labelNames: ['queue', 'status'],
      async collect() {
        const allQueues = [
          LinkCrawlerQueue,
          LowPriorityCrawlerQueue,
          OpenAIQueue,
          EmbeddingsQueue,
          SearchIndexingQueue,
          AdminMaintenanceQueue,
          VideoWorkerQueue,
          FeedQueue,
          AssetPreprocessingQueue,
          WebhookQueue,
          RuleEngineQueue,
          BackupQueue,
        ]
        const stats = await Promise.all(
          allQueues.map(async queue => ({
            name: queue.name(),
            stats: await queue.stats(),
          })),
        )
        for (const stat of stats) {
          this.set({ queue: stat.name, status: 'pending' }, stat.stats.pending)
          this.set({ queue: stat.name, status: 'running' }, stat.stats.running)
          this.set({ queue: stat.name, status: 'failed' }, stat.stats.failed)
          this.set({ queue: stat.name, status: 'pending_retry' }, stat.stats.pending_retry)
        }
      },
    }),
)

export const totalUsersGauge = getOrCreateMetric(
  'litekeep_total_users',
  () =>
    new Gauge({
      name: 'litekeep_total_users',
      help: 'Total number of registered users',
      async collect() {
        if (!serverConfig.prometheus.enabled) {
          return
        }
        try {
          const [res] = await db.select({ value: count() }).from(users)
          this.set(res.value)
        } catch (err) {
          logger.error('Error collecting totalUsersGauge:', err)
        }
      },
    }),
)

export const totalAssetSizeGauge = getOrCreateMetric(
  'litekeep_total_asset_size_bytes',
  () =>
    new Gauge({
      name: 'litekeep_total_asset_size_bytes',
      help: 'Total size of all assets stored in bytes',
      async collect() {
        if (!serverConfig.prometheus.enabled) {
          return
        }
        try {
          const [res] = await db.select({ totalSize: sql<number>`coalesce(sum(${assets.size}), 0)` }).from(assets)
          this.set(res.totalSize)
        } catch (err) {
          logger.error('Error collecting totalAssetSizeGauge:', err)
        }
      },
    }),
)

export const totalBookmarksGauge = getOrCreateMetric(
  'litekeep_total_bookmarks',
  () =>
    new Gauge({
      name: 'litekeep_total_bookmarks',
      help: 'Total number of bookmarks',
      async collect() {
        if (!serverConfig.prometheus.enabled) {
          return
        }
        try {
          const [res] = await db.select({ value: count() }).from(bookmarks)
          this.set(res.value)
        } catch (err) {
          logger.error('Error collecting totalBookmarksGauge:', err)
        }
      },
    }),
)

export const bookmarkCreationCounter = getOrCreateMetric(
  'litekeep_bookmark_creations_total',
  () =>
    new Counter({
      name: 'litekeep_bookmark_creations_total',
      help: 'Total number of bookmarks created',
      labelNames: ['type'],
    }),
)

export const apiRequestsTotalCounter = getOrCreateMetric(
  'litekeep_requests_total',
  () =>
    new Counter({
      name: 'litekeep_requests_total',
      help: 'Total number of API requests',
      labelNames: ['type', 'path', 'is_error'],
    }),
)

export const apiErrorsTotalCounter = getOrCreateMetric(
  'litekeep_errors_total',
  () =>
    new Counter({
      name: 'litekeep_errors_total',
      help: 'Total number of API errors',
      labelNames: ['type', 'path', 'code'],
    }),
)

export const apiRequestDurationSummary = getOrCreateMetric(
  'litekeep_request_duration_seconds',
  () =>
    new Histogram({
      name: 'litekeep_request_duration_seconds',
      help: 'Duration of API requests in seconds',
      labelNames: ['type', 'path'],
      buckets: [5e-3, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10],
    }),
)

export { register as metricsRegistry }
