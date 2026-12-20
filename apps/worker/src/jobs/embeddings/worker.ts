import type { ZEmbeddingsRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  Bookmark,
  deleteUserVectors,
  deleteVectorsByIds,
  EmbeddingsQueue,
  OpenAIQueue,
  upsertVectors,
} from '@liteuni/litekeep-core'
import { bookmarks } from '@liteuni/litekeep-db/schema'
import { getServerConfig, isVectorStoreConfigured } from '@liteuni/litekeep-shared/config'
import { EmbeddingClientFactory, isRemoteOnlyBindingError } from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'
import { and, eq } from 'drizzle-orm'

const maxEmbeddingContentExcerptLength = 3000
const maxEmbeddingMetadataLength = 800

function normalizeEmbeddingText(text: string | null | undefined): string | null {
  const normalized = text?.replace(/\s+/g, ' ').trim()
  return normalized !== undefined && normalized.length > 0 ? normalized : null
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text
  }
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

function appendProfileField(parts: string[], label: string, value: unknown): void {
  if (value instanceof Date) {
    parts.push(`${label}: ${value.toISOString().slice(0, 10)}`)
    return
  }
  if (typeof value !== 'string') {
    return
  }
  const normalized = normalizeEmbeddingText(value)
  if (normalized !== null) {
    parts.push(`${label}: ${normalized}`)
  }
}

async function buildEmbeddingText(
  env: LitekeepEnv,
  db: DB,
  bookmarkId: string,
): Promise<{ userId: string; text: string | null } | null> {
  const config = getServerConfig(env)
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: true,
      text: true,
      asset: true,
      tagsOnBookmarks: { with: { tag: true } },
    },
  })
  if (!bookmark) {
    return null
  }

  const parts: string[] = []
  appendProfileField(parts, 'Title', bookmark.title)
  parts.push(`Type: ${bookmark.type}`)

  const tags = bookmark.tagsOnBookmarks.map(t => t.tag.name).sort()
  if (tags.length > 0) {
    parts.push(`Tags: ${tags.join(', ')}`)
  }
  appendProfileField(parts, 'Summary', bookmark.summary)
  appendProfileField(parts, 'Note', bookmark.note)

  let rawContent: string | null = null
  if (bookmark.link !== null) {
    appendProfileField(parts, 'URL', bookmark.link.url.split(/[?#]/, 1)[0])
    appendProfileField(parts, 'Description', bookmark.link.description)
    appendProfileField(parts, 'Author', bookmark.link.author)
    appendProfileField(parts, 'Publisher', bookmark.link.publisher)
    appendProfileField(parts, 'Published', bookmark.link.datePublished)
    rawContent = await Bookmark.getBookmarkPlainTextContent(bookmark.link, bookmark.userId, env)
  } else if (bookmark.text !== null) {
    rawContent = bookmark.text.text
  } else if (bookmark.asset !== null) {
    appendProfileField(parts, 'File name', bookmark.asset.fileName)
    appendProfileField(parts, 'Asset type', bookmark.asset.assetType)
    if (bookmark.asset.metadata !== null && bookmark.asset.metadata.length > 0) {
      appendProfileField(parts, 'Metadata', truncateText(bookmark.asset.metadata, maxEmbeddingMetadataLength))
    }
    rawContent = bookmark.asset.content
  }

  const normalizedContent = normalizeEmbeddingText(rawContent)
  if (normalizedContent !== null) {
    const budget = Math.max(
      500,
      Math.min(maxEmbeddingContentExcerptLength, Math.floor(config.embedding.contextLength * 0.4)),
    )
    parts.push(`Content excerpt: ${truncateText(normalizedContent, budget)}`)
  }

  const fullText = parts.join('\n\n')
  return {
    userId: bookmark.userId,
    text:
      fullText.length > config.embedding.contextLength ? fullText.slice(0, config.embedding.contextLength) : fullText,
  }
}

async function enqueueTaggingFallback(env: LitekeepEnv, db: DB, bookmarkId: string): Promise<void> {
  const row = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { userId: true },
  })
  if (row) {
    await OpenAIQueue.enqueue(env, { bookmarkId, type: 'tag' }, { groupId: row.userId })
  }
}

async function handleIndexEmbedding(
  env: LitekeepEnv,
  db: DB,
  payload: Extract<ZEmbeddingsRequest, { type: 'index' }>,
): Promise<void> {
  await upsertVectors(env, [{ id: payload.bookmarkId, namespace: payload.userId, values: payload.embedding }])
  const stillExists = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, payload.bookmarkId),
    columns: { id: true },
  })
  if (!stillExists) {
    await deleteVectorsByIds(env, [payload.bookmarkId])
    return
  }
  await db.update(bookmarks).set({ embeddingStatus: 'success' }).where(eq(bookmarks.id, payload.bookmarkId))
}

async function handleEmbedBookmark(
  env: LitekeepEnv,
  db: DB,
  payload: Extract<ZEmbeddingsRequest, { type: 'embed' }>,
): Promise<void> {
  const shouldTag = payload.runTaggingOnComplete !== false
  const config = getServerConfig(env)
  if (!config.embedding.enableAutoIndexing && !payload.force) {
    if (shouldTag) {
      await enqueueTaggingFallback(env, db, payload.bookmarkId)
    }
    return
  }

  const embeddingClient = EmbeddingClientFactory.build(env)
  const profile = await buildEmbeddingText(env, db, payload.bookmarkId)
  if (!profile) {
    logger.warn(`[embeddings] Bookmark ${payload.bookmarkId} not found`)
    return
  }
  if (!embeddingClient || profile.text === null) {
    if (shouldTag) {
      await OpenAIQueue.enqueue(env, { bookmarkId: payload.bookmarkId, type: 'tag' }, { groupId: profile.userId })
    }
    return
  }

  const response = await embeddingClient.generateEmbeddingFromText([profile.text])
  if (response.embeddings.length === 0) {
    throw new Error(`No embeddings returned for bookmark ${payload.bookmarkId}`)
  }
  const embedding = response.embeddings[0]
  await EmbeddingsQueue.enqueue(
    env,
    { type: 'index', bookmarkId: payload.bookmarkId, userId: profile.userId, embedding },
    { groupId: profile.userId },
  )
  if (shouldTag) {
    await OpenAIQueue.enqueue(
      env,
      { bookmarkId: payload.bookmarkId, type: 'tag', embedding },
      { groupId: profile.userId },
    )
  }
}

async function handleEmbeddingsFailure(
  env: LitekeepEnv,
  db: DB,
  payload: ZEmbeddingsRequest,
  error: unknown,
  exhausted: boolean,
): Promise<boolean> {
  const isBookmarkJob = payload.type === 'index' || payload.type === 'embed'
  const shouldTagOnFallback = payload.type === 'embed' && payload.runTaggingOnComplete !== false

  if (isRemoteOnlyBindingError(error)) {
    const targetId = 'bookmarkId' in payload ? payload.bookmarkId : payload.userId
    logger.warn(`[embeddings] Skipping ${payload.type} for ${targetId}: binding requires remote mode`)
    if (isBookmarkJob) {
      await db
        .update(bookmarks)
        .set({ embeddingStatus: null })
        .where(and(eq(bookmarks.id, payload.bookmarkId), eq(bookmarks.embeddingStatus, 'pending')))
    }
    if (shouldTagOnFallback) {
      await enqueueTaggingFallback(env, db, payload.bookmarkId).catch(() => undefined)
    }
    return true
  }

  if (exhausted && isBookmarkJob) {
    await db.update(bookmarks).set({ embeddingStatus: 'failure' }).where(eq(bookmarks.id, payload.bookmarkId))
    if (shouldTagOnFallback) {
      await enqueueTaggingFallback(env, db, payload.bookmarkId).catch(() => undefined)
    }
  }
  return false
}

export async function runEmbeddingsJob(
  env: LitekeepEnv,
  db: DB,
  payload: ZEmbeddingsRequest,
  options: { attempt?: number; maxRetries?: number } = {},
): Promise<void> {
  const attempt = options.attempt ?? 0
  const maxRetries = options.maxRetries ?? 5

  if (!isVectorStoreConfigured(env)) {
    if (payload.type === 'embed' && payload.runTaggingOnComplete !== false) {
      await enqueueTaggingFallback(env, db, payload.bookmarkId)
    }
    return
  }

  try {
    switch (payload.type) {
      case 'delete_user':
        await deleteUserVectors(env, db, payload.userId)
        return
      case 'delete':
        await deleteVectorsByIds(env, [payload.bookmarkId])
        return
      case 'index':
        await handleIndexEmbedding(env, db, payload)
        return
      case 'embed':
        await handleEmbedBookmark(env, db, payload)
    }
  } catch (error) {
    if (await handleEmbeddingsFailure(env, db, payload, error, attempt >= maxRetries)) {
      return
    }
    throw error
  }
}
