import type { LitekeepEnv, QueueBinding, QueueMessageBinding } from '@liteuni/litekeep-shared/config'
import { initEventLogger } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { dispatchQueueEnvelope } from '@liteuni/litekeep-worker/jobs'
import { waitUntil } from '@vercel/functions'
import { handleCallback, send } from '@vercel/queue'
import { resolveVercelEnv } from '../env/resolve-env'

export const defaultVercelQueueTopic = 'litekeep-jobs'

type VercelQueueSendFn = (topicName: string, payload: unknown, options?: { delaySeconds?: number }) => Promise<unknown>

export interface CreateVercelQueueOptions {
  topic?: string
  sendFn?: VercelQueueSendFn
}

export function createVercelQueue(options: CreateVercelQueueOptions = {}): QueueBinding {
  const topic = options.topic ?? defaultVercelQueueTopic
  const sendFn = options.sendFn ?? send

  const enqueue = async (body: unknown, sendOptions?: { delaySeconds?: number }): Promise<void> => {
    await sendFn(
      topic,
      body,
      sendOptions?.delaySeconds !== undefined && sendOptions.delaySeconds > 0
        ? { delaySeconds: sendOptions.delaySeconds }
        : undefined,
    )
  }

  return {
    providerName: 'Vercel Queues',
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

export interface CreateWaitUntilQueueOptions {
  getEnv: () => LitekeepEnv
  waitUntilFn?: (promise: Promise<unknown>) => void
  dispatchFn?: typeof dispatchQueueEnvelope
}

export function createWaitUntilQueue(options: CreateWaitUntilQueueOptions): QueueBinding {
  const waitUntilFn = options.waitUntilFn ?? waitUntil
  const dispatchFn = options.dispatchFn ?? dispatchQueueEnvelope

  const enqueue = async (body: unknown): Promise<void> => {
    const task = (async () => {
      try {
        await dispatchFn(options.getEnv(), body, { attempt: 0 })
      } catch (error) {
        logger.error(`[queue:vercel-waitUntil] Job failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()
    waitUntilFn(task)
  }

  return {
    providerName: 'Vercel Background (waitUntil)',
    send: enqueue,
    async sendBatch(messages: Iterable<QueueMessageBinding>): Promise<void> {
      await Promise.all(Array.from(messages, async message => enqueue(message.body)))
    },
  }
}

export interface CreateVercelQueueConsumerOptions {
  getEnv?: () => LitekeepEnv
  dispatchFn?: typeof dispatchQueueEnvelope
}

export function createVercelQueueConsumer(options: CreateVercelQueueConsumerOptions = {}) {
  const getEnv = options.getEnv ?? (() => resolveVercelEnv())
  const dispatchFn = options.dispatchFn ?? dispatchQueueEnvelope

  return handleCallback(async (message, metadata) => {
    const env = getEnv()
    logger.setLevel(getServerConfig(env).logLevel)
    await initEventLogger('worker', env)
    await dispatchFn(env, message, { attempt: Math.max(0, metadata.deliveryCount - 1) })
  })
}
