import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { InferenceClient } from '@liteuni/litekeep-shared/inference'
import { Bookmark, triggerSearchReindex } from '@liteuni/litekeep-core'
import { bookmarks, customPrompts, users } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { buildSummarizationInput, buildSummaryMessages } from '@liteuni/litekeep-shared/inference'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { and, eq } from 'drizzle-orm'
import { logInferenceCacheStats } from '../../utils/inference-cache'

export type SummarizationOutcome = 'summarized' | 'skipped'

export async function runSummarization(
  env: LitekeepEnv,
  db: DB,
  bookmarkId: string,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
): Promise<SummarizationOutcome> {
  const config = getServerConfig(env)
  if (!config.inference.enableAutoSummarization) {
    return 'skipped'
  }

  const bookmarkData = await db.query.bookmarks.findFirst({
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
      text: { columns: { text: true } },
      asset: { columns: { content: true, fileName: true } },
    },
  })
  if (!bookmarkData) {
    throw new Error(`Bookmark with id ${bookmarkId} not found`)
  }

  const userSettings = await db.query.users.findFirst({
    where: eq(users.id, bookmarkData.userId),
    columns: { autoSummarizationEnabled: true, inferredTagLang: true },
  })
  if (userSettings?.autoSummarizationEnabled === false) {
    return 'skipped'
  }

  const linkPlainTextContent =
    bookmarkData.type === BookmarkTypes.LINK && bookmarkData.link !== null
      ? ((await Bookmark.getBookmarkPlainTextContent(bookmarkData.link, bookmarkData.userId, env)) ?? '')
      : ''

  const textToSummarize = buildSummarizationInput(bookmarkData, linkPlainTextContent)
  if (textToSummarize === null || textToSummarize.length === 0) {
    return 'skipped'
  }

  const prompts = await db.query.customPrompts.findMany({
    where: and(eq(customPrompts.userId, bookmarkData.userId), eq(customPrompts.appliesTo, 'summary')),
    columns: { text: true },
  })

  const summaryMessages = await buildSummaryMessages(
    userSettings?.inferredTagLang ?? config.inference.inferredTagLang,
    prompts.map(p => p.text),
    textToSummarize,
    config.inference.contextLength,
  )

  const summaryResult = await inferenceClient.inferFromText(summaryMessages.user, {
    schema: null,
    systemPrompt: summaryMessages.system,
    cacheKey: `litekeep:summary:${bookmarkData.userId}`,
    abortSignal,
  })
  logInferenceCacheStats('summary', bookmarkId, summaryResult)
  if (!summaryResult.response) {
    throw new Error(`Empty summary response for bookmark ${bookmarkId}`)
  }

  await db
    .update(bookmarks)
    .set({ summary: summaryResult.response, modifiedAt: new Date() })
    .where(eq(bookmarks.id, bookmarkId))

  await triggerSearchReindex(env, bookmarkId, { groupId: bookmarkData.userId })
  return 'summarized'
}
