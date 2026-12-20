import type { Config } from '@netlify/functions'
import { runScheduledCron } from '@liteuni/litekeep-worker/jobs'
import { resolveNetlifyEnv } from '../env/resolve-env'

export const config: Config = {
  schedule: '@hourly',
}

export default async function scheduledHourlyHandler(): Promise<void> {
  await runScheduledCron('hourly', resolveNetlifyEnv())
}
