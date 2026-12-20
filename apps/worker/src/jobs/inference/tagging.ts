import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { InferenceClient, InferenceResponse } from '@liteuni/litekeep-shared/inference'
import type { ZTagStyle } from '@liteuni/litekeep-shared/schemas/users'
import {
  ASSET_TYPES,
  Bookmark,
  buildImpersonatingAuthedContext,
  queryVectors,
  readAsset,
  RuleEngine,
  tagsService,
  triggerSearchReindex,
  WebhooksService,
} from '@liteuni/litekeep-core'
import { bookmarks, bookmarkTags, customPrompts, tagsOnBookmarks, users } from '@liteuni/litekeep-db/schema'
import { getServerConfig, isVectorStoreConfigured } from '@liteuni/litekeep-shared/config'
import {
  buildImageTaggingMessages,
  buildTextTaggingMessages,
  parseJsonFromLlmResponse,
} from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { bytesToBase64 } from '../../utils/encoding'
import { logInferenceCacheStats } from '../../utils/inference-cache'

const relevantTagTruncateLength = 1000
const relevantTagScoreThreshold = 0.75

const openAiTagsSchema = z.object({ tags: z.array(z.string()) })

function normalizeTag(tag: string): string {
  return tag.toLowerCase().replace(/[ \-_]/g, '')
}

async function fetchCustomPrompts(
  env: LitekeepEnv,
  db: DB,
  userId: string,
  appliesTo: 'text' | 'images',
): Promise<string[]> {
  const prompts = await db.query.customPrompts.findMany({
    where: and(eq(customPrompts.userId, userId), inArray(customPrompts.appliesTo, ['all_tagging', appliesTo])),
    columns: { text: true },
  })
  let promptTexts = prompts.map(p => p.text)
  if (prompts.some(p => p.text.includes('$tags') || p.text.includes('$aiTags') || p.text.includes('$userTags'))) {
    const ctx = await buildImpersonatingAuthedContext(userId, db, env)
    const tags = (await tagsService.list(ctx, {})).tags
    const tagsString = `[${tags
      .map(t => t.name)
      .sort()
      .join(', ')}]`
    const aiTagsString = `[${tags
      .filter(t => (t.numBookmarksByAttachedType.human ?? 0) === 0)
      .map(t => t.name)
      .sort()
      .join(', ')}]`
    const userTagsString = `[${tags
      .filter(t => Boolean(t.numBookmarksByAttachedType.human))
      .map(t => t.name)
      .sort()
      .join(', ')}]`
    promptTexts = promptTexts.map(p =>
      p.replaceAll('$tags', tagsString).replaceAll('$aiTags', aiTagsString).replaceAll('$userTags', userTagsString),
    )
  }
  return promptTexts
}

async function connectTags(env: LitekeepEnv, db: DB, bookmarkId: string, inferredTags: string[], userId: string) {
  if (inferredTags.length === 0) {
    return
  }

  const normalized = inferredTags.map(originalTag => ({
    originalTag,
    normalizedTag: normalizeTag(originalTag),
  }))

  const matchedTags = await db.query.bookmarkTags.findMany({
    where: and(
      eq(bookmarkTags.userId, userId),
      inArray(
        bookmarkTags.normalizedName,
        normalized.map(t => t.normalizedTag),
      ),
    ),
  })
  const matchedSet = new Set(matchedTags.map(t => normalizeTag(t.name)))
  const notFoundTagNames = normalized.filter(t => !matchedSet.has(t.normalizedTag)).map(t => t.originalTag)

  let newTagIds: string[] = []
  if (notFoundTagNames.length > 0) {
    const inserted = await db
      .insert(bookmarkTags)
      .values(notFoundTagNames.map(name => ({ name, userId })))
      .onConflictDoNothing()
      .returning({ id: bookmarkTags.id })
    newTagIds = inserted.map(t => t.id)
  }

  const existingAiTags = await db
    .select({ tagId: tagsOnBookmarks.tagId })
    .from(tagsOnBookmarks)
    .where(and(eq(tagsOnBookmarks.attachedBy, 'ai'), eq(tagsOnBookmarks.bookmarkId, bookmarkId)))

  type BatchItem = Parameters<typeof db.batch>[0][number]
  const allTagIds = [...new Set([...matchedTags.map(t => t.id), ...newTagIds])]
  const statements: BatchItem[] = [
    db
      .delete(tagsOnBookmarks)
      .where(and(eq(tagsOnBookmarks.attachedBy, 'ai'), eq(tagsOnBookmarks.bookmarkId, bookmarkId))),
  ]
  if (allTagIds.length > 0) {
    statements.push(
      db
        .insert(tagsOnBookmarks)
        .values(allTagIds.map(tagId => ({ tagId, bookmarkId, attachedBy: 'ai' as const })))
        .onConflictDoNothing(),
    )
  }
  await db.batch(statements as [BatchItem, ...BatchItem[]])

  await RuleEngine.triggerOnEvent(
    userId,
    bookmarkId,
    [
      ...existingAiTags.map(t => ({ type: 'tagRemoved' as const, tagId: t.tagId })),
      ...allTagIds.map(tagId => ({ type: 'tagAdded' as const, tagId })),
    ],
    db,
    env,
  )
}

async function getPotentiallyRelevantTags(
  env: LitekeepEnv,
  db: DB,
  bookmarkId: string,
  userId: string,
  embedding?: number[],
): Promise<string[] | null> {
  if (!isVectorStoreConfigured(env) || !embedding || embedding.length === 0) {
    return null
  }
  const response = await queryVectors(env, {
    userId,
    vector: embedding,
    limit: 11,
    rankingScoreThreshold: relevantTagScoreThreshold,
  })
  const similarIds = response.hits
    .filter(hit => hit.id !== bookmarkId)
    .map(hit => hit.id)
    .slice(0, 10)
  if (similarIds.length === 0) {
    return null
  }

  const tags = await db
    .selectDistinct({ name: bookmarkTags.name })
    .from(bookmarkTags)
    .leftJoin(tagsOnBookmarks, eq(bookmarkTags.id, tagsOnBookmarks.tagId))
    .where(inArray(tagsOnBookmarks.bookmarkId, similarIds))
    .limit(100)
  tags.sort((a, b) => a.name.length - b.name.length)

  const selected: string[] = []
  let lengthSoFar = 0
  for (const tag of tags) {
    const separatorLen = selected.length > 0 ? 2 : 0
    if (lengthSoFar + separatorLen + tag.name.length > relevantTagTruncateLength) {
      break
    }
    selected.push(tag.name)
    lengthSoFar += tag.name.length
  }
  return selected
}

async function inferBookmarkTags(
  env: LitekeepEnv,
  db: DB,
  bookmark: {
    userId: string
    link: {
      url: string
      title: string | null
      description: string | null
      htmlContent: string | null
      contentAssetId: string | null
    } | null
    text: { text: string | null } | null
    asset: { assetType: 'image' | 'pdf'; assetId: string; content: string | null } | null
  },
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  context: {
    inferredTagLang: string
    contextLength: number
    tagStyle: ZTagStyle
    curatedTagNames?: string[]
    relevantTags?: string[]
  },
): Promise<InferenceResponse | null> {
  const textCacheKey = `litekeep:tag-text:${bookmark.userId}`
  if (bookmark.link !== null) {
    const content = (await Bookmark.getBookmarkPlainTextContent(bookmark.link, bookmark.userId, env)) ?? ''
    if ((bookmark.link.description === null || bookmark.link.description.length === 0) && content.length === 0) {
      return null
    }
    const messages = await buildTextTaggingMessages(
      context.inferredTagLang,
      await fetchCustomPrompts(env, db, bookmark.userId, 'text'),
      `URL: ${bookmark.link.url}\nTitle: ${bookmark.link.title ?? ''}\nDescription: ${bookmark.link.description ?? ''}\nContent: ${content}`,
      context.contextLength,
      context.tagStyle,
      context.curatedTagNames,
      context.relevantTags,
    )
    return inferenceClient.inferFromText(messages.user, {
      schema: openAiTagsSchema,
      systemPrompt: messages.system,
      cacheKey: textCacheKey,
      abortSignal,
    })
  }
  if (bookmark.text !== null) {
    const messages = await buildTextTaggingMessages(
      context.inferredTagLang,
      await fetchCustomPrompts(env, db, bookmark.userId, 'text'),
      bookmark.text.text ?? '',
      context.contextLength,
      context.tagStyle,
      context.curatedTagNames,
      context.relevantTags,
    )
    return inferenceClient.inferFromText(messages.user, {
      schema: openAiTagsSchema,
      systemPrompt: messages.system,
      cacheKey: textCacheKey,
      abortSignal,
    })
  }
  if (bookmark.asset?.assetType === 'image') {
    const { asset, metadata } = await readAsset({ env, userId: bookmark.userId, assetId: bookmark.asset.assetId })
    if (metadata.contentType === ASSET_TYPES.IMAGE_GIF) {
      return null
    }
    const messages = buildImageTaggingMessages(
      context.inferredTagLang,
      await fetchCustomPrompts(env, db, bookmark.userId, 'images'),
      context.tagStyle,
      context.curatedTagNames,
      context.relevantTags,
    )
    return inferenceClient.inferFromImage(messages.user, metadata.contentType, bytesToBase64(asset), {
      schema: openAiTagsSchema,
      systemPrompt: messages.system,
      cacheKey: `litekeep:tag-image:${bookmark.userId}`,
      abortSignal,
    })
  }
  if (bookmark.asset?.assetType === 'pdf') {
    const messages = await buildTextTaggingMessages(
      context.inferredTagLang,
      await fetchCustomPrompts(env, db, bookmark.userId, 'text'),
      `Content: ${bookmark.asset.content ?? ''}`,
      context.contextLength,
      context.tagStyle,
      context.curatedTagNames,
      context.relevantTags,
    )
    return inferenceClient.inferFromText(messages.user, {
      schema: openAiTagsSchema,
      systemPrompt: messages.system,
      cacheKey: textCacheKey,
      abortSignal,
    })
  }
  return null
}

export async function runTagging(
  env: LitekeepEnv,
  db: DB,
  bookmarkId: string,
  inferenceClient: InferenceClient,
  abortSignal: AbortSignal,
  embedding?: number[],
): Promise<void> {
  const config = getServerConfig(env)
  if (!config.inference.enableAutoTagging) {
    return
  }

  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: { link: true, text: true, asset: true },
  })
  if (!bookmark) {
    throw new Error(`[inference] Bookmark ${bookmarkId} not found`)
  }

  const userSettings = await db.query.users.findFirst({
    where: eq(users.id, bookmark.userId),
    columns: { autoTaggingEnabled: true, tagStyle: true, curatedTagIds: true, inferredTagLang: true },
  })
  if (userSettings?.autoTaggingEnabled === false) {
    return
  }

  const tagStyle: ZTagStyle = userSettings?.tagStyle ?? 'as-generated'
  const inferredTagLang = userSettings?.inferredTagLang ?? config.inference.inferredTagLang
  let curatedTagNames: string[] | undefined
  let relevantTags: string[] | undefined

  if (userSettings?.curatedTagIds && userSettings.curatedTagIds.length > 0) {
    const tags = await db.query.bookmarkTags.findMany({
      where: and(eq(bookmarkTags.userId, bookmark.userId), inArray(bookmarkTags.id, userSettings.curatedTagIds)),
      columns: { name: true },
    })
    curatedTagNames = tags.map(t => t.name)
  } else {
    relevantTags =
      (await getPotentiallyRelevantTags(env, db, bookmarkId, bookmark.userId, embedding).catch(error => {
        logger.error(
          `[inference] Failed to find relevant tags: ${error instanceof Error ? error.message : String(error)}`,
        )
        return null
      })) ?? undefined
  }

  const response = await inferBookmarkTags(env, db, bookmark, inferenceClient, abortSignal, {
    inferredTagLang,
    contextLength: config.inference.contextLength,
    tagStyle,
    curatedTagNames,
    relevantTags,
  })

  if (!response) {
    return
  }

  logInferenceCacheStats(bookmark.asset?.assetType === 'image' ? 'tag-image' : 'tag-text', bookmarkId, response)

  const parsedTags = openAiTagsSchema
    .parse(parseJsonFromLlmResponse(response.response))
    .tags.map(raw => (raw.startsWith('#') ? raw.slice(1) : raw).trim())
  await connectTags(env, db, bookmarkId, parsedTags, bookmark.userId)

  const webhookService = new WebhooksService(db, env)
  await webhookService.triggerWebhook(bookmarkId, 'ai tagged', bookmark.userId, env, { groupId: bookmark.userId })
  await triggerSearchReindex(env, bookmarkId, { groupId: bookmark.userId })
}
