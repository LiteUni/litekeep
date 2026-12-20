import type { ZWebhookRequest } from '@liteuni/litekeep-core'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { addLogFields, WebhookQueue, zWebhookRequestSchema } from '@liteuni/litekeep-core'
import { db } from '@liteuni/litekeep-db'
import { bookmarks, webhooksTable } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getQueueClient } from '@liteuni/litekeep-shared/queueing'
import { eq } from 'drizzle-orm'
import { workerStatsCounter } from '../metrics'
import { fetchWithProxy } from '../network'
import { withWorkerEventLog, withWorkerTracing } from '../workerTracing'

export class WebhookWorker {
  static async build() {
    logger.info('Starting webhook worker ...')
    const worker = (await getQueueClient()).createRunner<ZWebhookRequest>(
      WebhookQueue,
      {
        run: withWorkerTracing('webhookWorker.run', withWorkerEventLog('webhookWorker.run', runWebhook)),
        onComplete: async job => {
          workerStatsCounter.labels('webhook', 'completed').inc()
          const jobId = job.id
          logger.info(`[webhook][${jobId}] Completed successfully`)
          return Promise.resolve()
        },
        onError: async job => {
          workerStatsCounter.labels('webhook', 'failed').inc()
          if (job.numRetriesLeft === 0) {
            workerStatsCounter.labels('webhook', 'failed_permanent').inc()
          }
          const jobId = job.id
          logger.error(`[webhook][${jobId}] webhook job failed: ${job.error}\n${job.error.stack}`)
          return Promise.resolve()
        },
      },
      {
        concurrency: serverConfig.webhook.numWorkers,
        pollIntervalMs: 1000,
        timeoutSecs: serverConfig.webhook.timeoutSec * (serverConfig.webhook.retryTimes + 1) + 1, //consider retry times, and timeout and add 1 second for other stuff
        validator: zWebhookRequestSchema,
      },
    )

    return worker
  }
}

async function fetchBookmark(bookmarkId: string) {
  return db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: {
        columns: {
          url: true,
        },
      },
    },
  })
}

async function fetchUserWebhooks(userId: string) {
  return db.query.webhooksTable.findMany({
    where: eq(webhooksTable.userId, userId),
  })
}

function canDeliverWebhookWithoutBookmark(operation: ZWebhookRequest['operation']) {
  return operation === 'deleted'
}

async function runWebhook(job: DequeuedJob<ZWebhookRequest>) {
  const jobId = job.id
  const webhookTimeoutSec = serverConfig.webhook.timeoutSec

  const { bookmarkId, operation } = job.data
  addLogFields<'webhookWorker.run'>({
    'bookmark.id': bookmarkId,
    'webhook.operation': operation,
  })
  const bookmark = await fetchBookmark(bookmarkId)
  if (!bookmark && !canDeliverWebhookWithoutBookmark(operation)) {
    logger.info(
      `[webhook][${jobId}] Bookmark with id ${bookmarkId} not found for "${operation}" webhook. Skipping webhook`,
    )
    return
  }

  const userId = job.data.userId ?? bookmark?.userId
  if (userId === undefined || userId.length === 0) {
    logger.error(`[webhook][${jobId}] Failed to find user for bookmark with id ${bookmarkId}. Skipping webhook`)
    return
  }

  const webhooks = await fetchUserWebhooks(userId)

  logger.info(
    `[webhook][${jobId}] Starting a webhook job for bookmark with id "${bookmarkId} for operation "${job.data.operation}"`,
  )

  const matchingWebhooks = webhooks.filter(w => w.events.includes(job.data.operation))
  addLogFields<'webhookWorker.run'>({
    'webhook.matching_count': matchingWebhooks.length,
  })

  async function sendWebhookAttempt(webhook: (typeof matchingWebhooks)[number]): Promise<boolean> {
    const url = webhook.url
    const webhookToken = webhook.token
    try {
      const response = await fetchWithProxy(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(webhookToken !== null && webhookToken.length > 0
            ? {
                Authorization: `Bearer ${webhookToken}`,
              }
            : {}),
        },
        body: JSON.stringify({
          jobId,
          bookmarkId,
          userId,
          url: bookmark?.link ? bookmark.link.url : undefined,
          type: bookmark?.type,
          operation: job.data.operation,
        }),
        signal: AbortSignal.timeout(webhookTimeoutSec * 1000),
      })

      if (!response.ok) {
        logger.error(`Webhook call to ${url} failed with status: ${response.status}`)
        return false
      }
      logger.info(`[webhook][${jobId}] Webhook to ${url} call succeeded`)
      return true
    } catch (error) {
      logger.error(
        `[webhook][${jobId}] Webhook to ${url} call failed: ${error instanceof Error ? error.message : String(error)}`,
      )
      return false
    }
  }

  async function deliverWebhookWithRetries(webhook: (typeof matchingWebhooks)[number]): Promise<boolean> {
    const url = webhook.url
    const maxAttempts = serverConfig.webhook.retryTimes + 1
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (await sendWebhookAttempt(webhook)) {
        return true
      }
      if (attempt + 1 < maxAttempts) {
        logger.info(`[webhook][${jobId}] Retrying webhook call to ${url}, attempt ${attempt + 2}`)
      }
    }
    return false
  }

  let deliveredCount = 0
  await Promise.allSettled(
    matchingWebhooks.map(async webhook => {
      if (await deliverWebhookWithRetries(webhook)) {
        deliveredCount++
      }
    }),
  )
  addLogFields<'webhookWorker.run'>({
    'webhook.delivered_count': deliveredCount,
    'webhook.failed_count': matchingWebhooks.length - deliveredCount,
  })
}
