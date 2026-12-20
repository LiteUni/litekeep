import type { ZOpenAIRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { zOpenAIRequestSchema } from '@liteuni/litekeep-core'
import { bookmarks } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { InferenceClientFactory, isRemoteOnlyBindingError } from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'
import { and, eq } from 'drizzle-orm'
import { runSummarization } from './summarize'
import { runTagging } from './tagging'

async function clearPendingInferenceStatus(db: DB, request: ZOpenAIRequest): Promise<void> {
  const isSummarize = request.type === 'summarize'
  await db
    .update(bookmarks)
    .set(isSummarize ? { summarizationStatus: null } : { taggingStatus: null })
    .where(
      and(
        eq(bookmarks.id, request.bookmarkId),
        eq(isSummarize ? bookmarks.summarizationStatus : bookmarks.taggingStatus, 'pending'),
      ),
    )
}

async function markInferenceFailure(db: DB, request: ZOpenAIRequest): Promise<void> {
  await db
    .update(bookmarks)
    .set(request.type === 'summarize' ? { summarizationStatus: 'failure' } : { taggingStatus: 'failure' })
    .where(eq(bookmarks.id, request.bookmarkId))
}

export async function runInferenceJob(
  env: LitekeepEnv,
  db: DB,
  rawPayload: ZOpenAIRequest,
  options: { attempt?: number; maxRetries?: number } = {},
): Promise<void> {
  const request = zOpenAIRequestSchema.parse(rawPayload)
  const attempt = options.attempt ?? 0
  const maxRetries = options.maxRetries ?? 5
  const config = getServerConfig(env)
  const abortSignal = AbortSignal.timeout(config.inference.jobTimeoutSec * 1000)

  const inferenceClient = InferenceClientFactory.build(env)
  if (!inferenceClient) {
    if (request.type === 'summarize') {
      await clearPendingInferenceStatus(db, request)
    }
    return
  }

  try {
    if (request.type === 'summarize') {
      const outcome = await runSummarization(env, db, request.bookmarkId, inferenceClient, abortSignal)
      if (outcome !== 'summarized') {
        await clearPendingInferenceStatus(db, request)
        return
      }
      await db.update(bookmarks).set({ summarizationStatus: 'success' }).where(eq(bookmarks.id, request.bookmarkId))
    } else {
      await runTagging(env, db, request.bookmarkId, inferenceClient, abortSignal, request.embedding)
      await db.update(bookmarks).set({ taggingStatus: 'success' }).where(eq(bookmarks.id, request.bookmarkId))
    }
  } catch (error) {
    if (isRemoteOnlyBindingError(error)) {
      logger.warn(
        `[inference] Skipping ${request.type} for bookmark "${request.bookmarkId}": binding requires remote mode`,
      )
      await clearPendingInferenceStatus(db, request)
      return
    }
    if (attempt >= maxRetries) {
      await markInferenceFailure(db, request)
    }
    throw error
  }
}
