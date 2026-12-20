import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { initEventLogger } from '@liteuni/litekeep-core'
import { createDb } from '@liteuni/litekeep-db'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { scheduleDailyBackups } from './backup/worker'
import { scheduleFeedRefreshJobs } from './feed/worker'
import { archiveCompletedImportSessions, processImportStagingBatch } from './import/worker'

export async function handleScheduled(controller: ScheduledController, env: LitekeepEnv): Promise<void> {
  logger.setLevel(getServerConfig(env).logLevel)
  await initEventLogger('worker', env)
  const db = createDb(env.DB as D1Database)
  const now = new Date(controller.scheduledTime)

  if (controller.cron === '0 0 * * *') {
    const scheduledBackups = await scheduleDailyBackups(env, db, now)
    const archivedImports = await archiveCompletedImportSessions(db)
    logger.info(
      `[cron] Scheduled ${scheduledBackups} daily/weekly backups; archived ${archivedImports} import sessions`,
    )
    return
  }

  if (controller.cron === '*/5 * * * *') {
    const importResult = await processImportStagingBatch(env, db)
    logger.info(`[cron] Import sweep processed=${importResult.processed} reset=${importResult.reset}`)
    if (now.getUTCMinutes() === 0) {
      const scheduledFeeds = await scheduleFeedRefreshJobs(env, db, now)
      logger.info(`[cron] Scheduled ${scheduledFeeds} RSS feed refreshes`)
    }
    return
  }

  logger.warn(`[cron] Unhandled cron expression: "${controller.cron}"`)
}
