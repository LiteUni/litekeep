import type { ZOpenAIRequest } from '@liteuni/litekeep-core'
import type { InferenceClient } from '@liteuni/litekeep-shared/inference'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { Buffer } from 'node:buffer'
import { addLogFields, Bookmark, setSpanAttributes, triggerSearchReindex } from '@liteuni/litekeep-core'
import { db } from '@liteuni/litekeep-db'
import { bookmarks, customPrompts, users } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import { buildSummarizationInput, buildSummaryPrompt } from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { and, eq } from 'drizzle-orm'
import { getBookmarkDomain } from '../../network'

async function fetchBookmarkDetailsForSummary(bookmarkId: string) {
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { id: true, userId: true, type: true },
    with: {
      link: {
        columns: {
          title: true,
          description: true,
          htmlContent: true,
          contentAssetId: true,
          crawlStatusCode: true,
          publisher: true,
          author: true,
          url: true,
        },
      },
      text: {
        columns: {
          text: true,
        },
      },
      asset: {
        columns: {
          content: true,
          fileName: true,
        },
      },
    },
  })

  if (!bookmark) {
    throw new Error(`Bookmark with id ${bookmarkId} not found`)
  }
  return bookmark
}

/**
 * Whether a summarization job actually produced a summary.
 *
 * A skipped job must not be recorded as a successful summarization: that is what
 * left asset bookmarks with `summarizationStatus = 'success'` and no summary.
 */
export type SummarizationOutcome = 'summarized' | 'skipped'

export async function runSummarization(
  bookmarkId: string,
  job: DequeuedJob<ZOpenAIRequest>,
  inferenceClient: InferenceClient,
): Promise<SummarizationOutcome> {
  if (!serverConfig.inference.enableAutoSummarization) {
    logger.debug(
      `[inference][${job.id}] Skipping summarization job for bookmark with id "${bookmarkId}" because it's disabled in the config.`,
    )
    return 'skipped'
  }
  const jobId = job.id

  logger.info(`[inference][${jobId}] Starting a summary job for bookmark with id "${bookmarkId}"`)

  const bookmarkData = await fetchBookmarkDetailsForSummary(bookmarkId)

  // Check user-level preference
  const userSettings = await db.query.users.findFirst({
    where: eq(users.id, bookmarkData.userId),
    columns: {
      autoSummarizationEnabled: true,
      inferredTagLang: true,
    },
  })

  setSpanAttributes({
    'user.id': bookmarkData.userId,
    'bookmark.id': bookmarkData.id,
    'inference.type': 'summarization',
  })
  addLogFields<'inferenceWorker.run'>({
    'user.id': bookmarkData.userId,
    'bookmark.url': bookmarkData.link?.url,
    'bookmark.domain': getBookmarkDomain(bookmarkData.link?.url),
    'bookmark.content_type': bookmarkData.type,
    'crawler.status_code': bookmarkData.link?.crawlStatusCode ?? undefined,
    'inference.model': serverConfig.inference.textModel,
  })

  if (userSettings?.autoSummarizationEnabled === false) {
    logger.debug(
      `[inference][${jobId}] Skipping summarization job for bookmark with id "${bookmarkId}" because user has disabled auto-summarization.`,
    )
    return 'skipped'
  }

  // Extracting the plain text content of a link hits the asset store, so it's
  // only resolved for the bookmark type that needs it.
  const linkPlainTextContent =
    bookmarkData.type === BookmarkTypes.LINK && bookmarkData.link !== null && bookmarkData.link !== undefined
      ? ((await Bookmark.getBookmarkPlainTextContent(bookmarkData.link, bookmarkData.userId)) ?? '')
      : ''

  const textToSummarize = buildSummarizationInput(bookmarkData, linkPlainTextContent)

  if (textToSummarize === null || textToSummarize.length === 0) {
    logger.info(
      `[inference][${jobId}] No content to summarize for bookmark ${bookmarkId} (type: ${bookmarkData.type}). Skipping summary.`,
    )
    return 'skipped'
  }

  const prompts = await db.query.customPrompts.findMany({
    where: and(eq(customPrompts.userId, bookmarkData.userId), eq(customPrompts.appliesTo, 'summary')),
    columns: {
      text: true,
    },
  })

  addLogFields<'inferenceWorker.run'>({
    'inference.prompt.custom_count': prompts.length,
  })

  const summaryPrompt = await buildSummaryPrompt(
    userSettings?.inferredTagLang ?? serverConfig.inference.inferredTagLang,
    prompts.map(p => p.text),
    textToSummarize,
    serverConfig.inference.contextLength,
  )

  addLogFields<'inferenceWorker.run'>({
    'inference.prompt.size': Buffer.byteLength(summaryPrompt, 'utf8'),
  })

  const summaryResult = await inferenceClient.inferFromText(summaryPrompt, {
    schema: null, // Summaries are typically free-form text
    abortSignal: job.abortSignal,
  })

  if (!summaryResult.response) {
    throw new Error(
      `[inference][${jobId}] Failed to summarize bookmark ${bookmarkId}, empty response from inference client.`,
    )
  }

  addLogFields<'inferenceWorker.run'>({
    'inference.summary.size': Buffer.byteLength(summaryResult.response, 'utf8'),
    'inference.total_tokens': summaryResult.totalTokens,
  })

  logger.info(
    `[inference][${jobId}] Generated summary for bookmark "${bookmarkId}" using ${summaryResult.totalTokens} tokens.`,
  )

  await db
    .update(bookmarks)
    .set({
      summary: summaryResult.response,
      modifiedAt: new Date(),
    })
    .where(eq(bookmarks.id, bookmarkId))

  await triggerSearchReindex(bookmarkId, {
    priority: job.priority,
    groupId: bookmarkData.userId,
  })

  return 'summarized'
}
