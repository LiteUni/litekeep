import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { initEventLogger } from '@liteuni/litekeep-core'
import { createDb } from '@liteuni/litekeep-db'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { scheduleDailyBackups } from './backup/worker'
import { scheduleFeedRefreshJobs } from './feed/worker'
import { archiveCompletedImportSessions, processImportStagingBatch } from './import/worker'

export type ScheduledCronMode = 'daily' | 'hourly' | 'frequent' | 'all'

export interface ScheduledEventLike {
  readonly cron: string
  readonly scheduledTime: number
}

export interface ScheduledCronResult {
  scheduledBackups?: number
  archivedImports?: number
  importProcessed?: number
  importReset?: number
  scheduledFeeds?: number
}

export async function runScheduledCron(
  mode: ScheduledCronMode,
  env: LitekeepEnv,
  scheduledTime = Date.now(),
): Promise<ScheduledCronResult> {
  logger.setLevel(getServerConfig(env).logLevel)
  await initEventLogger('worker', env)
  const db = createDb(env)
  const now = new Date(scheduledTime)
  const result: ScheduledCronResult = {}

  if (mode === 'daily' || mode === 'all') {
    const scheduledBackups = await scheduleDailyBackups(env, db, now)
    const archivedImports = await archiveCompletedImportSessions(db)
    result.scheduledBackups = scheduledBackups
    result.archivedImports = archivedImports
    logger.info(
      `[cron] Scheduled ${scheduledBackups} daily/weekly backups; archived ${archivedImports} import sessions`,
    )
  }

  if (mode === 'frequent' || mode === 'hourly' || mode === 'all') {
    const importResult = await processImportStagingBatch(env, db)
    result.importProcessed = importResult.processed
    result.importReset = importResult.reset
    logger.info(`[cron] Import sweep processed=${importResult.processed} reset=${importResult.reset}`)
  }

  if (mode === 'hourly' || mode === 'all' || (mode === 'frequent' && now.getUTCMinutes() === 0)) {
    const scheduledFeeds = await scheduleFeedRefreshJobs(env, db, now)
    result.scheduledFeeds = scheduledFeeds
    logger.info(`[cron] Scheduled ${scheduledFeeds} RSS feed refreshes`)
  }

  return result
}

export async function handleScheduled(controller: ScheduledEventLike, env: LitekeepEnv): Promise<void> {
  if (controller.cron === '0 0 * * *' || controller.cron === '@daily') {
    await runScheduledCron('daily', env, controller.scheduledTime)
    return
  }

  if (controller.cron === '*/5 * * * *') {
    await runScheduledCron('frequent', env, controller.scheduledTime)
    return
  }

  if (controller.cron === '0 * * * *' || controller.cron === '@hourly') {
    await runScheduledCron('hourly', env, controller.scheduledTime)
    return
  }

  logger.setLevel(getServerConfig(env).logLevel)
  await initEventLogger('worker', env)
  logger.warn(`[cron] Unhandled cron expression: "${controller.cron}"`)
}
