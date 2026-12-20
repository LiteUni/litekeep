import type { ScheduledCronMode } from '../jobs/scheduled-handler'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { Context } from 'hono'
import { verifyQueueWebhookSecret } from '@liteuni/litekeep-core'
import { Hono } from 'hono'
import { runScheduledCron } from '../jobs/scheduled-handler'
import { extractWebhookSecret } from './internal-queue'

const validCronModes = new Set<ScheduledCronMode>(['daily', 'hourly', 'frequent', 'all'])

function parseCronMode(rawJob: string | undefined): ScheduledCronMode | null {
  if (rawJob === undefined || rawJob.trim() === '') {
    return 'all'
  }
  const normalized = rawJob.trim() as ScheduledCronMode
  return validCronModes.has(normalized) ? normalized : null
}

async function handleCronRequest(c: Context<{ Bindings: LitekeepEnv }>) {
  const expectedSecret = c.env.CRON_SECRET?.trim() ?? ''
  if (expectedSecret.length === 0) {
    return c.json({ code: 'SERVICE_UNAVAILABLE', message: 'HTTP cron endpoint is not configured' }, 503)
  }

  const providedSecret = extractWebhookSecret(c.req.header('x-cron-secret'), c.req.header('authorization'))
  if (providedSecret === undefined || !(await verifyQueueWebhookSecret(expectedSecret, providedSecret))) {
    return c.json({ code: 'UNAUTHORIZED', message: 'Unauthorized' }, 401)
  }

  const job = parseCronMode(c.req.query('job'))
  if (job === null) {
    return c.json({ code: 'BAD_REQUEST', message: 'Invalid cron job mode' }, 400)
  }

  const result = await runScheduledCron(job, c.env)
  return c.json({ ok: true, job, ...result }, 200)
}

export const internalCronRoute = new Hono<{ Bindings: LitekeepEnv }>()
  .get('/', handleCronRequest)
  .post('/', handleCronRequest)
