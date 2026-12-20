import type { AuthedContext, ZBackupRequest } from '@liteuni/litekeep-core'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  addLogFields,
  Backup,
  BackupQueue,
  buildImpersonatingAuthedContext,
  List,
  QuotaService,
  saveAssetFromFile,
} from '@liteuni/litekeep-core'
import { db } from '@liteuni/litekeep-db'
import { assets, AssetTypes, bookmarksInLists, users } from '@liteuni/litekeep-db/schema'
import { toExportFormat, toExportListFormat } from '@liteuni/litekeep-shared/import-export'
import logger from '@liteuni/litekeep-shared/logger'
import { getQueueClient } from '@liteuni/litekeep-shared/queueing'
import { createId } from '@paralleldrive/cuid2'
import { ZipArchive } from 'archiver'
import { and, eq, inArray } from 'drizzle-orm'
import cron from 'node-cron'
import { workerStatsCounter } from '../metrics'
import { withWorkerEventLog, withWorkerTracing } from '../workerTracing'
import { fetchBookmarksInBatches } from './utils/fetchBookmarks'

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function scheduleDailyBackups(): Promise<void> {
  logger.info('[backup] Scheduling daily backup jobs ...')
  try {
    const usersWithBackups = await db.query.users.findMany({
      columns: {
        id: true,
        backupsFrequency: true,
      },
      where: eq(users.backupsEnabled, true),
    })

    logger.info(`[backup] Found ${usersWithBackups.length} users with backups enabled`)

    const now = new Date()
    const currentDay = now.toISOString().split('T')[0] // YYYY-MM-DD

    for (const user of usersWithBackups) {
      // Deterministically schedule backups throughout the day based on user ID
      // This spreads the load across 24 hours
      const hash = createHash('sha256').update(user.id).digest('hex')
      const hashNum = Number.parseInt(hash.substring(0, 8), 16)

      // For daily: schedule within 24 hours
      // For weekly: only schedule on the user's designated day of week
      let shouldSchedule = false
      let delayMs = 0

      if (user.backupsFrequency === 'daily') {
        shouldSchedule = true
        // Spread across 24 hours (86400000 ms)
        delayMs = hashNum % 86400000
      } else if (user.backupsFrequency === 'weekly') {
        // Use hash to determine day of week (0-6)
        const userDayOfWeek = hashNum % 7
        const currentDayOfWeek = now.getDay()

        if (userDayOfWeek === currentDayOfWeek) {
          shouldSchedule = true
          // Spread across 24 hours
          delayMs = hashNum % 86400000
        }
      }

      if (shouldSchedule) {
        const idempotencyKey = `${user.id}-${currentDay}`

        await BackupQueue.enqueue(
          {
            userId: user.id,
          },
          {
            delayMs,
            idempotencyKey,
          },
        )

        logger.info(
          `[backup] Scheduled backup for user ${user.id} with delay ${Math.round(delayMs / 1000 / 60)} minutes`,
        )
      }
    }

    logger.info('[backup] Finished scheduling backup jobs')
  } catch (error) {
    logger.error(`[backup] Error scheduling backup jobs: ${formatError(error)}`)
  }
}

/** Run daily at midnight UTC */
export const BackupSchedulingWorker = cron.createTask('0 0 * * *', () => {
  void scheduleDailyBackups()
})

export class BackupWorker {
  static async build() {
    logger.info('Starting backup worker ...')
    const worker = (await getQueueClient()).createRunner<ZBackupRequest>(
      BackupQueue,
      {
        run: withWorkerTracing('backupWorker.run', withWorkerEventLog('backupWorker.run', run)),
        onComplete: async job => {
          workerStatsCounter.labels('backup', 'completed').inc()
          const jobId = job.id
          logger.info(`[backup][${jobId}] Completed successfully`)
        },
        onError: async job => {
          workerStatsCounter.labels('backup', 'failed').inc()
          if (job.numRetriesLeft === 0) {
            workerStatsCounter.labels('backup', 'failed_permanent').inc()
          }
          const jobId = job.id
          logger.error(`[backup][${jobId}] Backup job failed: ${job.error}\n${job.error?.stack}`)

          // Mark backup as failed
          if (
            job.data?.backupId !== undefined &&
            job.data.backupId.length > 0 &&
            job.data?.userId !== undefined &&
            job.data.userId.length > 0
          ) {
            try {
              const authCtx = await buildImpersonatingAuthedContext(job.data.userId)
              const backup = await Backup.fromId(authCtx, job.data.backupId)
              await backup.update({
                status: 'failure',
                errorMessage: job.error?.message || 'Unknown error',
              })
            } catch (err) {
              logger.error(`[backup][${jobId}] Failed to mark backup as failed: ${formatError(err)}`)
            }
          }
        },
      },
      {
        concurrency: 2, // Process 2 backups at a time
        pollIntervalMs: 5000,
        timeoutSecs: 600, // 10 minutes timeout for large exports
      },
    )

    return worker
  }
}

async function run(req: DequeuedJob<ZBackupRequest>) {
  const jobId = req.id
  const userId = req.data.userId
  const backupId = req.data.backupId
  addLogFields<'backupWorker.run'>({ 'user.id': userId })

  logger.info(`[backup][${jobId}] Starting backup for user ${userId} ...`)

  // Fetch user settings to check if backups are enabled and get retention
  const user = await db.query.users.findFirst({
    columns: {
      id: true,
      backupsRetentionDays: true,
    },
    where: eq(users.id, userId),
  })

  if (!user) {
    logger.info(`[backup][${jobId}] User not found: ${userId}. Skipping.`)
    return
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const tempJsonPath = join(tmpdir(), `litekeep-backup-${userId}-${timestamp}.json`)
  const tempZipPath = join(tmpdir(), `litekeep-backup-${userId}-${timestamp}.zip`)

  let backup: Backup | null = null

  try {
    // Step 1: Stream bookmarks to JSON file
    const ctx = await buildImpersonatingAuthedContext(userId)
    const backupInstance = await (backupId !== undefined && backupId.length > 0
      ? Backup.fromId(ctx, backupId)
      : Backup.create(ctx))
    backup = backupInstance
    // Ensure backupId is attached to job data so error handler can mark failure.
    req.data.backupId = backupInstance.id
    addLogFields<'backupWorker.run'>({ 'backup.id': backupInstance.id })

    const bookmarkCount = await streamBookmarksToJsonFile(ctx, tempJsonPath, jobId)
    addLogFields<'backupWorker.run'>({
      'backup.bookmark_count': bookmarkCount,
    })

    logger.info(`[backup][${jobId}] Streamed ${bookmarkCount} bookmarks to JSON file`)

    // Step 2: Compress the JSON file as zip
    logger.info(`[backup][${jobId}] Compressing JSON file as zip ...`)
    await createZipArchiveFromFile(tempJsonPath, timestamp, tempZipPath)

    const fileStats = await stat(tempZipPath)
    const compressedSize = fileStats.size
    const jsonStats = await stat(tempJsonPath)
    addLogFields<'backupWorker.run'>({
      'backup.uncompressed_size': jsonStats.size,
      'backup.compressed_size': compressedSize,
    })

    logger.info(`[backup][${jobId}] Compressed ${jsonStats.size} bytes to ${compressedSize} bytes`)

    // Step 3: Check quota and store as asset
    const quotaApproval = await QuotaService.checkStorageQuota(db, userId, compressedSize)
    const assetId = createId()
    const fileName = `litekeep-backup-${timestamp}.zip`

    // Step 4: Create asset record
    await db.insert(assets).values({
      id: assetId,
      assetType: AssetTypes.BACKUP,
      size: compressedSize,
      contentType: 'application/zip',
      fileName,
      bookmarkId: null,
      userId,
    })
    await saveAssetFromFile({
      userId,
      assetId,
      assetPath: tempZipPath,
      metadata: {
        contentType: 'application/zip',
        fileName,
      },
      quotaApproved: quotaApproval,
    })

    // Step 5: Update backup record
    await backupInstance.update({
      size: compressedSize,
      bookmarkCount,
      status: 'success',
      assetId,
    })

    logger.info(
      `[backup][${jobId}] Successfully created backup for user ${userId} with ${bookmarkCount} bookmarks (${compressedSize} bytes)`,
    )

    // Step 6: Clean up old backups based on retention
    await cleanupOldBackups(ctx, user.backupsRetentionDays, jobId)
  } catch (error) {
    if (backup) {
      try {
        await backup.update({
          status: 'failure',
          errorMessage: error instanceof Error ? error.message : 'Unknown error',
        })
      } catch (updateError) {
        logger.error(`[backup][${jobId}] Failed to mark backup ${backup.id} as failed: ${formatError(updateError)}`)
      }
    }
    throw error
  } finally {
    // Final cleanup of temporary files
    try {
      await unlink(tempJsonPath)
    } catch {
      // Ignore errors during cleanup
    }
    try {
      await unlink(tempZipPath)
    } catch {
      // Ignore errors during cleanup
    }
  }
}

async function fetchBatchListMemberships(
  dbClient: AuthedContext['db'],
  manualListIds: string[],
  batchBookmarkIds: string[],
): Promise<Map<string, string[]>> {
  const bookmarkListMap = new Map<string, string[]>()
  if (manualListIds.length === 0 || batchBookmarkIds.length === 0) {
    return bookmarkListMap
  }
  const memberships = await dbClient
    .select({
      bookmarkId: bookmarksInLists.bookmarkId,
      listId: bookmarksInLists.listId,
    })
    .from(bookmarksInLists)
    .where(and(inArray(bookmarksInLists.listId, manualListIds), inArray(bookmarksInLists.bookmarkId, batchBookmarkIds)))
  for (const m of memberships) {
    const existing = bookmarkListMap.get(m.bookmarkId) ?? []
    existing.push(m.listId)
    bookmarkListMap.set(m.bookmarkId, existing)
  }
  return bookmarkListMap
}

/**
 * Streams bookmarks to a JSON file in batches to avoid loading everything into memory
 * @returns The total number of bookmarks written
 */
async function streamBookmarksToJsonFile(ctx: AuthedContext, outputPath: string, jobId: string): Promise<number> {
  const allLists = await List.getAllOwned(ctx)
  const exportedLists = allLists.map(l => toExportListFormat(l.asZBookmarkList()))
  const manualListIds = allLists.filter(l => l.asZBookmarkList().type === 'manual').map(l => l.id)

  return new Promise((resolve, reject) => {
    const writeStream = createWriteStream(outputPath, { encoding: 'utf-8' })
    let bookmarkCount = 0
    let isFirst = true

    writeStream.on('error', reject)
    writeStream.write('{"lists":')
    writeStream.write(JSON.stringify(exportedLists))
    writeStream.write(',"bookmarks":[')

    void (async () => {
      try {
        for await (const batch of fetchBookmarksInBatches(ctx, 1000)) {
          const bookmarkListMap = await fetchBatchListMemberships(
            ctx.db,
            manualListIds,
            batch.map(b => b.id),
          )
          for (const bookmark of batch) {
            const exported = toExportFormat(bookmark, bookmarkListMap.get(bookmark.id) ?? [])
            if (exported.content !== null) {
              if (!isFirst) {
                writeStream.write(',')
              }
              writeStream.write(JSON.stringify(exported))
              isFirst = false
              bookmarkCount++
            }
          }
          if (bookmarkCount % 1000 === 0) {
            logger.info(`[backup][${jobId}] Streamed ${bookmarkCount} bookmarks so far...`)
          }
        }
        writeStream.write(']}')
        writeStream.end()
        writeStream.on('finish', () => {
          resolve(bookmarkCount)
        })
      } catch (error) {
        writeStream.destroy()
        reject(error)
      }
    })()
  })
}

/**
 * Creates a zip archive from a JSON file (streaming from disk instead of memory)
 */
async function createZipArchiveFromFile(jsonFilePath: string, timestamp: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const archive = new ZipArchive({
      zlib: { level: 9 }, // Maximum compression
    })

    const output = createWriteStream(outputPath)

    output.on('close', () => {
      resolve()
    })

    output.on('error', reject)
    archive.on('error', reject)

    // Pipe archive data to the file
    archive.pipe(output)

    // Add the JSON file to the zip (streaming from disk)
    const jsonFileName = `litekeep-backup-${timestamp}.json`
    archive.file(jsonFilePath, { name: jsonFileName })

    void archive.finalize()
  })
}

/**
 * Cleans up old backups based on retention policy
 */
async function cleanupOldBackups(ctx: AuthedContext, retentionDays: number, jobId: string) {
  try {
    logger.info(`[backup][${jobId}] Cleaning up backups older than ${retentionDays} days for user ${ctx.user.id} ...`)

    const oldBackups = await Backup.findOldBackups(ctx, retentionDays)

    if (oldBackups.length === 0) {
      return
    }

    logger.info(`[backup][${jobId}] Found ${oldBackups.length} old backups to delete for user ${ctx.user.id}`)

    // Delete each backup using the model's delete method
    for (const backup of oldBackups) {
      try {
        await backup.delete()
        logger.info(`[backup][${jobId}] Deleted backup ${backup.id} for user ${ctx.user.id}`)
      } catch (error) {
        logger.warn(`[backup][${jobId}] Failed to delete backup ${backup.id}: ${formatError(error)}`)
      }
    }

    logger.info(`[backup][${jobId}] Successfully cleaned up ${oldBackups.length} old backups for user ${ctx.user.id}`)
  } catch (error) {
    logger.error(`[backup][${jobId}] Error cleaning up old backups for user ${ctx.user.id}: ${formatError(error)}`)
  }
}
