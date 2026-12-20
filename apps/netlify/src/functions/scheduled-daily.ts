import type { Config } from '@netlify/functions'
import { runScheduledCron } from '@liteuni/litekeep-worker/jobs'
import { resolveNetlifyEnv } from '../env/resolve-env'

export const config: Config = {
  schedule: '@daily',
}

export default async function scheduledDailyHandler(): Promise<void> {
  await runScheduledCron('daily', resolveNetlifyEnv())
}
