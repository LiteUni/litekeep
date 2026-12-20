import type { ZSearchIndexingRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { BookmarkSearchDocument } from '@liteuni/litekeep-shared/search'
import {
  Bookmark,
  deleteBookmarkFts,
  deleteUserFts,
  indexBookmarkFts,
  zSearchIndexingRequestSchema,
} from '@liteuni/litekeep-core'
import { bookmarks } from '@liteuni/litekeep-db/schema'
import logger from '@liteuni/litekeep-shared/logger'
import { eq } from 'drizzle-orm'

export async function runSearchIndexingJob(
  env: LitekeepEnv,
  db: DB,
  rawPayload: ZSearchIndexingRequest,
): Promise<void> {
  const request = zSearchIndexingRequestSchema.parse(rawPayload)

  if (request.type === 'delete_user') {
    await deleteUserFts(env.DB, request.userId)
    return
  }

  if (request.type === 'delete') {
    await deleteBookmarkFts(env.DB, request.bookmarkId, request.userId)
    return
  }

  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, request.bookmarkId),
    with: {
      link: true,
      text: true,
      asset: true,
      tagsOnBookmarks: {
        with: { tag: true },
      },
    },
  })
  if (!bookmark) {
    logger.warn(`[search] Bookmark ${request.bookmarkId} not found, skipping index`)
    return
  }

  const document: BookmarkSearchDocument = {
    id: bookmark.id,
    userId: bookmark.userId,
    ...(bookmark.link !== null
      ? {
          url: bookmark.link.url,
          linkTitle: bookmark.link.title,
          description: bookmark.link.description,
          content: await Bookmark.getBookmarkPlainTextContent(bookmark.link, bookmark.userId, env),
          publisher: bookmark.link.publisher,
          author: bookmark.link.author,
          datePublished: bookmark.link.datePublished,
          dateModified: bookmark.link.dateModified,
        }
      : {}),
    ...(bookmark.asset !== null
      ? {
          content: bookmark.asset.content,
          metadata: bookmark.asset.metadata,
          fileName: bookmark.asset.fileName,
        }
      : {}),
    ...(bookmark.text !== null ? { content: bookmark.text.text } : {}),
    note: bookmark.note,
    summary: bookmark.summary,
    title: bookmark.title,
    createdAt: bookmark.createdAt.toISOString(),
    tags: bookmark.tagsOnBookmarks.map(t => t.tag.name),
  }

  await indexBookmarkFts(env.DB, document)

  const stillExists = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmark.id),
    columns: { id: true },
  })
  if (!stillExists) {
    await deleteBookmarkFts(env.DB, bookmark.id, bookmark.userId)
  }
}
