import type { ZWebhookRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { bookmarks, webhooksTable } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { eq } from 'drizzle-orm'
import { safeFetch } from '../network'

export async function runWebhookJob(env: LitekeepEnv, db: DB, payload: ZWebhookRequest): Promise<void> {
  const config = getServerConfig(env)
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, payload.bookmarkId),
    with: { link: { columns: { url: true } } },
  })
  if (!bookmark && payload.operation !== 'deleted') {
    return
  }

  const userId = payload.userId ?? bookmark?.userId
  if (userId === undefined || userId.length === 0) {
    return
  }

  const webhooks = await db.query.webhooksTable.findMany({ where: eq(webhooksTable.userId, userId) })
  const matching = webhooks.filter(w => w.events.includes(payload.operation))
  const maxAttempts = config.webhook.retryTimes + 1

  await Promise.allSettled(
    matching.map(async webhook => {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const response = await safeFetch(webhook.url, {
            env,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(webhook.token !== null && webhook.token.length > 0
                ? { Authorization: `Bearer ${webhook.token}` }
                : {}),
            },
            body: JSON.stringify({
              bookmarkId: payload.bookmarkId,
              userId,
              url: bookmark?.link?.url,
              type: bookmark?.type,
              operation: payload.operation,
            }),
            signal: AbortSignal.timeout(config.webhook.timeoutSec * 1000),
          })
          await response.body?.cancel().catch(() => undefined)
          if (response.ok) {
            return
          }
          logger.error(`[webhook] Call to ${webhook.url} failed with status ${response.status}`)
        } catch (error) {
          logger.error(
            `[webhook] Call to ${webhook.url} failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
    }),
  )
}
