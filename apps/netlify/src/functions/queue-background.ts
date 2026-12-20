import { initEventLogger, verifyQueueWebhookSecret } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { dispatchQueueEnvelope } from '@liteuni/litekeep-worker/jobs'
import { resolveNetlifyEnv } from '../env/resolve-env'

const maxInlineDelaySeconds = 30

function extractSecret(req: Request): string | undefined {
  const explicit = req.headers.get('x-queue-webhook-secret')?.trim() ?? ''
  if (explicit.length > 0) {
    return explicit
  }
  const authorization = req.headers.get('authorization')?.trim()
  if (authorization === undefined) {
    return undefined
  }
  const match = /^Bearer\s+(\S.*)$/i.exec(authorization)
  return match?.[1]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export default async function queueBackgroundHandler(req: Request): Promise<Response> {
  const env = resolveNetlifyEnv()
  const webhookSecret = env.QUEUE_WEBHOOK_SECRET?.trim() ?? ''
  const authSecret = env.BETTER_AUTH_SECRET?.trim() ?? ''
  const expectedSecret = webhookSecret.length > 0 ? webhookSecret : authSecret
  if (expectedSecret.length === 0) {
    return Response.json(
      { code: 'SERVICE_UNAVAILABLE', message: 'Queue webhook secret is not configured' },
      { status: 503 },
    )
  }

  const providedSecret = extractSecret(req)
  if (providedSecret === undefined || !(await verifyQueueWebhookSecret(expectedSecret, providedSecret))) {
    return Response.json({ code: 'UNAUTHORIZED', message: 'Unauthorized' }, { status: 401 })
  }

  let rawBody: unknown
  try {
    rawBody = await req.json()
  } catch {
    return Response.json({ code: 'BAD_REQUEST', message: 'Invalid JSON body' }, { status: 400 })
  }

  const envelope = isRecord(rawBody) && 'envelope' in rawBody ? rawBody.envelope : rawBody
  const rawDelay = isRecord(rawBody) && typeof rawBody.delaySeconds === 'number' ? rawBody.delaySeconds : 0
  if (rawDelay > 0) {
    // Clamp sleep so delayed jobs do not burn the 15-minute background slot waiting
    const waitMs = Math.min(rawDelay, maxInlineDelaySeconds) * 1000
    await new Promise(resolve => {
      setTimeout(resolve, waitMs)
    })
  }

  logger.setLevel(getServerConfig(env).logLevel)
  await initEventLogger('worker', env)
  await dispatchQueueEnvelope(env, envelope, { attempt: 0 })
  return Response.json({ ok: true }, { status: 200 })
}
