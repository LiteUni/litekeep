import type { LitekeepEnv, QueueBinding, QueueMessageBinding } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { dispatchQueueEnvelope } from '@liteuni/litekeep-worker/jobs'

export interface CreateNetlifyQueueOptions {
  backgroundUrl?: string
  secret?: string
  waitUntil?: (promise: Promise<unknown>) => void
  getEnv: () => LitekeepEnv
  fetchImpl?: typeof fetch
  dispatchFn?: typeof dispatchQueueEnvelope
}

export function createNetlifyQueue(options: CreateNetlifyQueueOptions): QueueBinding {
  const fetchImpl: typeof fetch = options.fetchImpl ?? (async (input, init) => globalThis.fetch(input, init))
  const dispatchFn = options.dispatchFn ?? dispatchQueueEnvelope

  const enqueue = async (body: unknown, sendOptions?: { delaySeconds?: number }): Promise<void> => {
    if (options.backgroundUrl !== undefined && options.secret !== undefined && options.secret.length > 0) {
      const response = await fetchImpl(options.backgroundUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-queue-webhook-secret': options.secret,
        },
        body: JSON.stringify({
          envelope: body,
          ...(sendOptions?.delaySeconds !== undefined ? { delaySeconds: sendOptions.delaySeconds } : {}),
        }),
      })
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim().slice(0, 500)
        throw new Error(
          detail
            ? `Netlify background queue failed (${response.status}): ${detail}`
            : `Netlify background queue failed (${response.status})`,
        )
      }
      return
    }

    const task = (async () => {
      try {
        await dispatchFn(options.getEnv(), body, { attempt: 0 })
      } catch (error) {
        logger.error(`[queue:netlify-inline] Job failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()

    if (options.waitUntil !== undefined) {
      options.waitUntil(task)
      return
    }
    await task
  }

  return {
    providerName: 'Netlify Background Functions',
    send: enqueue,
    async sendBatch(messages: Iterable<QueueMessageBinding>): Promise<void> {
      await Promise.all(
        Array.from(messages, async message =>
          enqueue(
            message.body,
            message.delaySeconds !== undefined ? { delaySeconds: message.delaySeconds } : undefined,
          ),
        ),
      )
    },
  }
}
