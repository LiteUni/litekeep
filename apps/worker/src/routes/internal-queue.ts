import type { QueueEnvelope } from '@liteuni/litekeep-core'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { initEventLogger, parseQueueEnvelope, verifyQueueWebhookSecret } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { Hono } from 'hono'
import { dispatchQueueEnvelope } from '../jobs/queue-handler'

interface IncomingQueueMessage {
  body: unknown
  attempt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function extractWebhookSecret(
  secretHeader: string | undefined,
  authorizationHeader: string | undefined,
): string | undefined {
  const explicitSecret = secretHeader?.trim() ?? ''
  if (explicitSecret.length > 0) {
    return explicitSecret
  }
  if (authorizationHeader === undefined) {
    return undefined
  }
  const match = /^Bearer\s+(\S.*)$/i.exec(authorizationHeader.trim())
  return match?.[1]
}

function parseAttemptHeader(value: string | undefined): number {
  if (value === undefined || value.trim() === '') {
    return 0
  }
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
}

function normalizeIncomingMessage(entry: unknown, defaultAttempt: number): IncomingQueueMessage {
  if (isRecord(entry) && 'body' in entry) {
    const attempt =
      typeof entry.attempts === 'number' && Number.isInteger(entry.attempts) && entry.attempts > 0
        ? entry.attempts - 1
        : defaultAttempt
    return { body: entry.body, attempt }
  }
  return { body: entry, attempt: defaultAttempt }
}

function extractIncomingMessages(rawBody: unknown, defaultAttempt: number): IncomingQueueMessage[] {
  if (isRecord(rawBody) && Array.isArray(rawBody.messages)) {
    return rawBody.messages.map(entry => normalizeIncomingMessage(entry, defaultAttempt))
  }
  return [normalizeIncomingMessage(rawBody, defaultAttempt)]
}

function parseIncomingMessages(
  rawBody: unknown,
  defaultAttempt: number,
): { messages: { envelope: QueueEnvelope; attempt: number }[] } | { error: string } {
  const incomingMessages = extractIncomingMessages(rawBody, defaultAttempt)
  const messages: { envelope: QueueEnvelope; attempt: number }[] = []
  for (const message of incomingMessages) {
    try {
      messages.push({ envelope: parseQueueEnvelope(message.body), attempt: message.attempt })
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Invalid queue envelope' }
    }
  }
  return { messages }
}

export const internalQueueRoute = new Hono<{ Bindings: LitekeepEnv }>().post('/', async c => {
  const webhookSecret = c.env.QUEUE_WEBHOOK_SECRET?.trim() ?? ''
  const authToken = c.env.QUEUE_AUTH_TOKEN?.trim() ?? ''
  const expectedSecret = webhookSecret.length > 0 ? webhookSecret : authToken
  if (expectedSecret.length === 0) {
    return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'HTTP queue consumer is not configured' }, 503)
  }

  const providedSecret = extractWebhookSecret(c.req.header('x-queue-webhook-secret'), c.req.header('authorization'))
  if (providedSecret === undefined || !(await verifyQueueWebhookSecret(expectedSecret, providedSecret))) {
    return c.json({ code: 'UNAUTHORIZED', message: 'Unauthorized' }, 401)
  }

  let rawBody: unknown
  try {
    rawBody = await c.req.json()
  } catch {
    return c.json({ code: 'BAD_REQUEST', message: 'Invalid JSON body' }, 400)
  }

  logger.setLevel(getServerConfig(c.env).logLevel)
  await initEventLogger('worker', c.env)

  const attemptHeader = c.req.header('x-queue-attempt')?.trim() ?? ''
  const headerAttempt = parseAttemptHeader(attemptHeader.length > 0 ? attemptHeader : c.req.header('upstash-retried'))

  const parsed = parseIncomingMessages(rawBody, headerAttempt)
  if ('error' in parsed) {
    // Return 400 so permanent schema errors are not retried indefinitely
    return c.json({ code: 'BAD_REQUEST', message: parsed.error }, 400)
  }

  for (const message of parsed.messages) {
    try {
      await dispatchQueueEnvelope(c.env, message.envelope, { attempt: message.attempt })
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      logger.error(`[queue:http] Failed ${message.envelope.queue} (attempt ${message.attempt + 1}): ${errorMessage}`)
      return c.json({ code: 'INTERNAL_SERVER_ERROR', message: errorMessage }, 500)
    }
  }

  return c.json({ ok: true }, 200)
})
