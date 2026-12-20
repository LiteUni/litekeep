import type { AuthedContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { EnqueueOptions } from '@liteuni/litekeep-shared/queueing'
import type {
  ZBareBookmark,
  ZBookmark,
  ZBookmarkContent,
  ZBookmarkReadableContent,
  ZBookmarkReadableContentFormat,
  ZBookmarkSource,
  ZPublicBookmark,
} from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZCursor } from '@liteuni/litekeep-shared/schemas/pagination'
import type { AnyColumn, SQL } from 'drizzle-orm'
import {
  assets,
  AssetTypes,
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarksInLists,
  bookmarkTags,
  bookmarkTexts,
  customPrompts,
  rssFeedImportsTable,
  tagsOnBookmarks,
  userReadingProgress,
  users,
} from '@liteuni/litekeep-db/schema'
import { SUPPORTED_BOOKMARK_ASSET_TYPES } from '@liteuni/litekeep-shared/assetdb'
import { getServerConfig, isVectorStoreConfigured } from '@liteuni/litekeep-shared/config'
import { toExportFormat, toExportListFormat, toNetscapeFormat } from '@liteuni/litekeep-shared/import-export'
import { EmbeddingClientFactory, InferenceClientFactory } from '@liteuni/litekeep-shared/inference'
import { buildSummaryMessages } from '@liteuni/litekeep-shared/inference/prompts.server'
import { buildSummarizationInput } from '@liteuni/litekeep-shared/inference/summarization'
import logger from '@liteuni/litekeep-shared/logger'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import {
  BookmarkTypes,
  DEFAULT_NUM_BOOKMARKS_PER_PAGE,
  MAX_NUM_BOOKMARKS_PER_PAGE,
  zBookmarkReadableContentFormatSchema,
  zGetBookmarksRequestSchema,
  zManipulatedTagSchema,
  zNewBookmarkRequestSchema,
  zSearchBookmarksRequestSchema,
  zUpdateBookmarksRequestSchema,
} from '@liteuni/litekeep-shared/schemas/bookmarks'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search'
import { getAlignedExpiry } from '@liteuni/litekeep-shared/signed-tokens'
import { getBookmarkLinkAssetIdOrUrl, getBookmarkTitle } from '@liteuni/litekeep-shared/utils/bookmark-utils'
import { htmlToPlainText } from '@liteuni/litekeep-shared/utils/html-utils'
import { ANCHOR_TEXT_MAX_LENGTH } from '@liteuni/litekeep-shared/utils/reading-progress-dom'
import { normalizeTagName } from '@liteuni/litekeep-shared/utils/tag'
import { and, asc, desc, eq, getTableColumns, gt, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm'
import invariant from 'tiny-invariant'
import { z } from 'zod'
import { sha256Hex } from '../auth/crypto'
import { assertAdmin, assertApiKeyScope } from '../auth/scopes'
import { badRequest, forbidden, internalError, notFound } from '../errors/app-error'
import { addLogFields, emitRateLimitedEvent, logEvent, runWithRequestEventLog } from '../events/index'
import {
  AssetPreprocessingQueue,
  buildCrawlIdempotencyKey,
  EmbeddingsQueue,
  LinkCrawlerQueue,
  LowPriorityCrawlerQueue,
  OpenAIQueue,
  queuePriority,
  SearchIndexingQueue,
  triggerSearchReindex,
  VideoWorkerQueue,
} from '../queues/queues'
import { checkRateLimit, enforceRateLimit } from '../rate-limit/rate-limit'
import { RuleEngine } from '../rules/rule-engine'
import { searchBookmarksFts } from '../search/fts'
import { getPreferredLinkPreview } from '../search/link-preview'
import { reciprocalRankFusion } from '../search/ranking'
import { getBookmarkIdsFromMatcher } from '../search/search'
import { queryVectors } from '../search/vectorize'
import { deleteAsset, readAsset } from '../storage/asset-db'
import { mapDBAssetTypeToUserType } from '../storage/attachments'
import { QuotaService } from '../storage/quota'
import { Asset } from './assets'
import { List } from './lists'
import { parseInput } from './validation'
import { WebhooksService } from './webhooks'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function _inferBookmarkQuery(db: DB) {
  return db.query.bookmarks.findFirst({
    with: {
      tagsOnBookmarks: {
        with: {
          tag: true,
        },
      },
      link: true,
      text: true,
      asset: true,
      assets: true,
    },
  })
}

type BookmarkQueryReturnType = NonNullable<Awaited<ReturnType<typeof _inferBookmarkQuery>>>

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([\da-f]+);/gi, (_m, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/gi, '&')
}

// Pure-JS HTML-to-Markdown converter because turndown requires a global DOM document
function htmlToMarkdown(html: string): string {
  let out = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(
      /<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi,
      (_m, code: string) => `\n\n\`\`\`\n${code}\n\`\`\`\n\n`,
    )
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_m, level: string, inner: string) => `\n\n${'#'.repeat(Number(level))} ${inner.trim()}\n\n`,
    )
    .replace(
      /<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi,
      (_m, inner: string) => `\n\n> ${inner.trim().replace(/\n+/g, '\n> ')}\n\n`,
    )
    .replace(
      /<a\s[^>]*href=(["'])([^"']*)\1[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, _q: string, href: string, text: string) => `[${text.trim()}](${href})`,
    )
    .replace(
      /<img\s[^>]*alt=(["'])([^"']*)\1[^>]*src=(["'])([^"']*)\3[^>]*>/gi,
      (_m, _q1: string, alt: string, _q2: string, src: string) => `![${alt}](${src})`,
    )
    .replace(
      /<img\s[^>]*src=(["'])([^"']*)\1[^>]*alt=(["'])([^"']*)\3[^>]*>/gi,
      (_m, _q1: string, src: string, _q2: string, alt: string) => `![${alt}](${src})`,
    )
    .replace(/<img\s[^>]*src=(["'])([^"']*)\1[^>]*>/gi, (_m, _q: string, src: string) => `![](${src})`)
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `- ${inner.trim()}\n`)
    .replace(/<hr\s*\/?>/gi, '\n\n---\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|header|footer|main|nav|ul|ol|tr|table|thead|tbody)[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')

  out = decodeBasicEntities(out)
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
const bookmarksQueriedWindowMs = 10 * 60 * 1000
const semanticSearchRateLimitConfig = {
  name: 'bookmarks.searchBookmarks.semantic',
  windowMs: 60 * 1000,
  maxRequests: 300,
} as const
const highBookmarkCreationRateLimitConfig = {
  name: 'bookmarks.createBookmark.highVolume',
  windowMs: 5 * 60 * 1000,
  maxRequests: 30,
} as const
const hybridCandidatesPerSource = MAX_NUM_BOOKMARKS_PER_PAGE
// Cosine similarity floor drops weakly related hits
const semanticScoreThreshold = 0.2
// Automated bulk flows rely on dedup for idempotency instead of unarchiving
const resaveExemptSources: ReadonlySet<ZBookmarkSource> = new Set(['rss', 'import'])

function safeUrlHost(url: string | undefined): string | undefined {
  if (url === undefined || url.length === 0) {
    return undefined
  }
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

function recordBookmarksQueried(ctx: AuthedContext): void {
  emitRateLimitedEvent('bookmarks.queried', `bookmarks.queried:${ctx.user.id}`, bookmarksQueriedWindowMs, {
    'user.id': ctx.user.id,
  })
}

async function shouldUseLowPriorityQueues(ctx: AuthedContext): Promise<boolean> {
  try {
    const result = await checkRateLimit(ctx.env, highBookmarkCreationRateLimitConfig, ctx.user.id)
    return !result.allowed
  } catch {
    return false
  }
}

async function attemptToDedupLink(ctx: AuthedContext, url: string) {
  const result = await ctx.db
    .select({ id: bookmarkLinks.id })
    .from(bookmarkLinks)
    .leftJoin(bookmarks, eq(bookmarks.id, bookmarkLinks.id))
    .where(and(eq(bookmarkLinks.url, url), eq(bookmarks.userId, ctx.user.id)))

  if (result.length === 0) {
    return null
  }
  return (await Bookmark.fromId(ctx, result[0].id, false)).asZBookmark()
}

type LoadedBookmarksInput = z.infer<typeof zGetBookmarksRequestSchema> & { ids?: string[] }
type CreateBookmarkInput = z.infer<typeof zNewBookmarkRequestSchema>
type UpdateBookmarkInput = z.infer<typeof zUpdateBookmarksRequestSchema>

interface LoadedBookmarkRow {
  bookmarksSq: typeof bookmarks.$inferSelect
  bookmarkLinks: typeof bookmarkLinks.$inferSelect | null
  bookmarkTexts: typeof bookmarkTexts.$inferSelect | null
  bookmarkAssets: typeof bookmarkAssets.$inferSelect | null
}

interface LoadedTagRow {
  bookmarkId: string
  attachedBy: (typeof tagsOnBookmarks.$inferSelect)['attachedBy']
  tag: typeof bookmarkTags.$inferSelect
}

interface LoadedAssetRow {
  bookmarkId: string | null
  id: string
  assetType: (typeof assets.$inferSelect)['assetType']
  fileName: string | null
  size: (typeof assets.$inferSelect)['size']
}

async function resolveListScope(
  ctx: AuthedContext,
  input: LoadedBookmarksInput,
): Promise<{ listId: string | undefined; smartListCondition: SQL | undefined }> {
  let listId = input.listId
  const filterCount = [listId, input.tagId, input.rssFeedId].filter(f => f !== undefined).length
  if (filterCount > 1) {
    throw badRequest('Cannot filter by multiple of listId, tagId, and rssFeedId simultaneously')
  }

  let smartListCondition: SQL | undefined
  if (listId !== undefined && listId.length > 0) {
    const list = await List.fromId(ctx, listId)
    if (list.type === 'smart') {
      smartListCondition = await list.getBookmarksCondition()
      listId = undefined
    }
  }
  return { listId, smartListCondition }
}

function buildCursorCondition(
  cursor: ZCursor | null | undefined,
  sortOrder: LoadedBookmarksInput['sortOrder'],
  createdAtCol: typeof bookmarks.createdAt,
  idCol: typeof bookmarks.id,
): SQL | undefined {
  if (cursor === undefined || cursor === null) {
    return undefined
  }
  const timeCondition = sortOrder === 'asc' ? gt(createdAtCol, cursor.createdAt) : lt(createdAtCol, cursor.createdAt)
  return or(timeCondition, and(eq(createdAtCol, cursor.createdAt), lte(idCol, cursor.id)))
}

function buildStateFilter(
  userId: string,
  column: typeof bookmarks.archived | typeof bookmarks.favourited,
  value: boolean | undefined,
  includesOthersBookmarks: boolean,
): SQL | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!includesOthersBookmarks) {
    return eq(column, value)
  }
  // Collaborators see others' bookmarks with presented archived/favourited = false
  return value
    ? and(eq(bookmarks.userId, userId), eq(column, true))
    : or(ne(bookmarks.userId, userId), eq(column, false))
}

function buildBookmarksSubquery(
  ctx: AuthedContext,
  input: LoadedBookmarksInput,
  limit: number,
  listId: string | undefined,
  smartListCondition: SQL | undefined,
) {
  const buildCommonFilters = (includesOthersBookmarks = false): (SQL | undefined)[] => [
    smartListCondition,
    buildStateFilter(ctx.user.id, bookmarks.archived, input.archived, includesOthersBookmarks),
    buildStateFilter(ctx.user.id, bookmarks.favourited, input.favourited, includesOthersBookmarks),
    input.ids ? inArray(bookmarks.id, input.ids) : undefined,
  ]
  const orderBy = [
    input.sortOrder === 'asc' ? asc(bookmarks.createdAt) : desc(bookmarks.createdAt),
    desc(bookmarks.id),
  ] as const
  const cursorCondition = buildCursorCondition(input.cursor, input.sortOrder, bookmarks.createdAt, bookmarks.id)

  if (listId !== undefined) {
    return ctx.db.$with('bookmarksSq').as(
      ctx.db
        .select(getTableColumns(bookmarks))
        .from(bookmarksInLists)
        .innerJoin(bookmarks, eq(bookmarks.id, bookmarksInLists.bookmarkId))
        .where(and(eq(bookmarksInLists.listId, listId), ...buildCommonFilters(true), cursorCondition))
        .limit(limit + 1)
        .orderBy(...orderBy),
    )
  }
  if (input.tagId !== undefined) {
    return ctx.db.$with('bookmarksSq').as(
      ctx.db
        .select(getTableColumns(bookmarks))
        .from(tagsOnBookmarks)
        .innerJoin(bookmarks, eq(bookmarks.id, tagsOnBookmarks.bookmarkId))
        .where(
          and(
            eq(tagsOnBookmarks.tagId, input.tagId),
            eq(bookmarks.userId, ctx.user.id),
            ...buildCommonFilters(),
            cursorCondition,
          ),
        )
        .limit(limit + 1)
        .orderBy(...orderBy),
    )
  }
  if (input.rssFeedId !== undefined) {
    return ctx.db.$with('bookmarksSq').as(
      ctx.db
        .select(getTableColumns(bookmarks))
        .from(rssFeedImportsTable)
        .innerJoin(bookmarks, eq(bookmarks.id, rssFeedImportsTable.bookmarkId))
        .where(
          and(
            eq(rssFeedImportsTable.rssFeedId, input.rssFeedId),
            eq(bookmarks.userId, ctx.user.id),
            ...buildCommonFilters(),
            cursorCondition,
          ),
        )
        .limit(limit + 1)
        .orderBy(...orderBy),
    )
  }
  return ctx.db.$with('bookmarksSq').as(
    ctx.db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, ctx.user.id), ...buildCommonFilters(), cursorCondition))
      .limit(limit + 1)
      .orderBy(...orderBy),
  )
}

function extractBookmarkContentFromRow(row: LoadedBookmarkRow): ZBookmarkContent {
  if (row.bookmarkLinks !== null) {
    return {
      type: BookmarkTypes.LINK,
      url: row.bookmarkLinks.url,
      title: row.bookmarkLinks.title,
      description: row.bookmarkLinks.description,
      imageUrl: row.bookmarkLinks.imageUrl,
      favicon: row.bookmarkLinks.favicon,
      htmlContent:
        row.bookmarkLinks.contentAssetId !== null && row.bookmarkLinks.contentAssetId.length > 0
          ? null
          : (row.bookmarkLinks.htmlContent ?? null),
      contentAssetId: row.bookmarkLinks.contentAssetId,
      readerViewStatus: row.bookmarkLinks.readerViewStatus,
      readerViewScore: row.bookmarkLinks.readerViewScore,
      preferredPreview: getPreferredLinkPreview({
        readerViewStatus: row.bookmarkLinks.readerViewStatus,
        readerViewReasons: row.bookmarkLinks.readerViewReasons,
        crawlStatusCode: row.bookmarkLinks.crawlStatusCode,
        hasScreenshot: false,
      }),
      crawlStatus: row.bookmarkLinks.crawlStatus,
      crawledAt: row.bookmarkLinks.crawledAt,
      author: row.bookmarkLinks.author,
      publisher: row.bookmarkLinks.publisher,
      datePublished: row.bookmarkLinks.datePublished,
      dateModified: row.bookmarkLinks.dateModified,
    }
  }
  if (row.bookmarkTexts !== null) {
    return {
      type: BookmarkTypes.TEXT,
      text: row.bookmarkTexts.text ?? '',
      sourceUrl: row.bookmarkTexts.sourceUrl ?? null,
    }
  }
  if (row.bookmarkAssets !== null) {
    return {
      type: BookmarkTypes.ASSET,
      assetId: row.bookmarkAssets.assetId,
      assetType: row.bookmarkAssets.assetType,
      fileName: row.bookmarkAssets.fileName,
      sourceUrl: row.bookmarkAssets.sourceUrl ?? null,
      size: null,
      content: row.bookmarkAssets.content ?? null,
    }
  }
  return { type: BookmarkTypes.UNKNOWN }
}

const linkAssetFieldByType: Partial<
  Record<
    (typeof assets.$inferSelect)['assetType'],
    'pdfAssetId' | 'fullPageArchiveAssetId' | 'imageAssetId' | 'videoAssetId' | 'precrawledArchiveAssetId'
  >
> = {
  [AssetTypes.LINK_PDF]: 'pdfAssetId',
  [AssetTypes.LINK_FULL_PAGE_ARCHIVE]: 'fullPageArchiveAssetId',
  [AssetTypes.LINK_BANNER_IMAGE]: 'imageAssetId',
  [AssetTypes.LINK_VIDEO]: 'videoAssetId',
  [AssetTypes.LINK_PRECRAWLED_ARCHIVE]: 'precrawledArchiveAssetId',
}

function applyLinkAssetToContent(
  content: Extract<ZBookmarkContent, { type: typeof BookmarkTypes.LINK }>,
  asset: LoadedAssetRow,
  link: typeof bookmarkLinks.$inferSelect,
): void {
  if (asset.assetType === AssetTypes.LINK_SCREENSHOT) {
    content.screenshotAssetId = asset.id
    content.preferredPreview = getPreferredLinkPreview({
      readerViewStatus: link.readerViewStatus,
      readerViewReasons: link.readerViewReasons,
      crawlStatusCode: link.crawlStatusCode,
      hasScreenshot: true,
    })
    return
  }
  const field = linkAssetFieldByType[asset.assetType]
  if (field !== undefined) {
    content[field] = asset.id
  }
}

function assembleBookmarksFromRows(
  results: LoadedBookmarkRow[],
  tagRows: LoadedTagRow[],
  assetRows: LoadedAssetRow[],
): ZBookmark[] {
  const bookmarksMap = new Map<string, ZBookmark>()
  for (const row of results) {
    const bookmarkId = row.bookmarksSq.id
    if (!bookmarksMap.has(bookmarkId)) {
      bookmarksMap.set(bookmarkId, {
        ...row.bookmarksSq,
        firstCreatedAt: row.bookmarksSq.dbCreatedAt,
        content: extractBookmarkContentFromRow(row),
        tags: [],
        assets: [],
      })
    }
  }

  for (const row of tagRows) {
    bookmarksMap.get(row.bookmarkId)?.tags.push({
      ...row.tag,
      attachedBy: row.attachedBy,
    })
  }

  const linksById = new Map(results.map(r => [r.bookmarksSq.id, r.bookmarkLinks]))
  for (const asset of assetRows) {
    const bookmark = bookmarksMap.get(asset.bookmarkId!)
    if (bookmark === undefined) {
      continue
    }
    if (bookmark.content.type === BookmarkTypes.LINK) {
      const link = linksById.get(asset.bookmarkId!)
      invariant(link, 'a link bookmark must have a corresponding bookmarkLinks row')
      applyLinkAssetToContent(bookmark.content, asset, link)
    } else if (bookmark.content.type === BookmarkTypes.ASSET && asset.id === bookmark.content.assetId) {
      bookmark.content.size = asset.size
    }
    bookmark.assets.push({
      id: asset.id,
      assetType: mapDBAssetTypeToUserType(asset.assetType),
      fileName: asset.fileName,
      size: asset.size,
    })
  }

  return Array.from(bookmarksMap.values())
}

async function hydrateLinkHtmlAssets(bookmarksArr: ZBookmark[], env: LitekeepEnv): Promise<void> {
  await Promise.all(
    bookmarksArr.map(async bookmark => {
      if (
        bookmark.content.type === BookmarkTypes.LINK &&
        bookmark.content.contentAssetId !== undefined &&
        bookmark.content.contentAssetId !== null &&
        bookmark.content.contentAssetId.length > 0 &&
        (bookmark.content.htmlContent === undefined ||
          bookmark.content.htmlContent === null ||
          bookmark.content.htmlContent.length === 0)
      ) {
        try {
          const asset = await readAsset({
            env,
            userId: bookmark.userId,
            assetId: bookmark.content.contentAssetId,
          })
          bookmark.content.htmlContent = textDecoder.decode(asset.asset)
        } catch (error) {
          console.warn(`Failed to read HTML content asset ${bookmark.content.contentAssetId}:`, error)
        }
      }
    }),
  )
}

function sortLoadedBookmarks(bookmarksArr: ZBookmark[], sortOrder: LoadedBookmarksInput['sortOrder']): void {
  bookmarksArr.sort((a, b) => {
    if (a.createdAt.getTime() !== b.createdAt.getTime()) {
      return sortOrder === 'asc'
        ? a.createdAt.getTime() - b.createdAt.getTime()
        : b.createdAt.getTime() - a.createdAt.getTime()
    }
    return b.id.localeCompare(a.id)
  })

  for (const b of bookmarksArr) {
    b.tags.sort((a, c) => (a.attachedBy === 'ai' ? 1 : c.attachedBy === 'ai' ? -1 : 0))
  }
}

async function handleExistingLinkBookmark(
  ctx: AuthedContext,
  input: Extract<CreateBookmarkInput, { type: typeof BookmarkTypes.LINK }>,
): Promise<(ZBookmark & { alreadyExists: boolean }) | null> {
  const alreadyExists = await attemptToDedupLink(ctx, input.url)
  if (!alreadyExists) {
    return null
  }
  addLogFields({
    'bookmark.id': alreadyExists.id,
    'bookmark.already_existed': true,
  })
  if (input.source !== undefined && resaveExemptSources.has(input.source)) {
    return { ...alreadyExists, alreadyExists: true }
  }
  const now = new Date()
  const resaved = {
    createdAt: input.createdAt ?? now,
    archived: input.archived ?? false,
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.favourited !== undefined ? { favourited: input.favourited } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
  }
  await ctx.db
    .update(bookmarks)
    .set({ ...resaved, modifiedAt: now })
    .where(and(eq(bookmarks.userId, ctx.user.id), eq(bookmarks.id, alreadyExists.id)))
  await Promise.all([
    triggerSearchReindex(ctx.env, alreadyExists.id, { groupId: ctx.user.id }),
    new WebhooksService(ctx.db, ctx.env).triggerWebhook(alreadyExists.id, 'edited', ctx.user.id, ctx.env, {
      groupId: ctx.user.id,
    }),
  ])

  return {
    ...alreadyExists,
    ...resaved,
    modifiedAt: now,
    alreadyExists: true,
  }
}

async function validateCreateBookmarkAssets(ctx: AuthedContext, input: CreateBookmarkInput): Promise<void> {
  if (
    input.type === BookmarkTypes.LINK &&
    input.precrawledArchiveId !== undefined &&
    input.precrawledArchiveId.length > 0
  ) {
    await Asset.ensureOwnership(ctx, input.precrawledArchiveId)
  }
  if (input.type === BookmarkTypes.ASSET) {
    const uploadedAsset = await Asset.fromId(ctx, input.assetId)
    uploadedAsset.ensureOwnership()
    if (
      uploadedAsset.asset.contentType === null ||
      !SUPPORTED_BOOKMARK_ASSET_TYPES.has(uploadedAsset.asset.contentType)
    ) {
      throw badRequest('Unsupported asset type')
    }
  }
}

async function insertCreatedBookmark(
  ctx: AuthedContext,
  input: CreateBookmarkInput,
): Promise<ZBookmark & { alreadyExists: boolean }> {
  const quotaResult = await QuotaService.canCreateBookmark(ctx.db, ctx.user.id, ctx.env)
  if (!quotaResult.result) {
    throw forbidden(quotaResult.reason)
  }

  const bookmarkId = globalThis.crypto.randomUUID()
  const insertBookmarkStmt = ctx.db
    .insert(bookmarks)
    .values({
      id: bookmarkId,
      userId: ctx.user.id,
      title: input.title,
      type: input.type,
      archived: input.archived,
      favourited: input.favourited,
      note: input.note,
      summary: input.summary,
      createdAt: input.createdAt,
      source: input.source,
      summarizationStatus: 'pending',
    })
    .returning()

  switch (input.type) {
    case BookmarkTypes.LINK: {
      const insertLinkStmt = ctx.db
        .insert(bookmarkLinks)
        .values({
          id: bookmarkId,
          url: input.url.trim(),
        })
        .returning()
      if (input.precrawledArchiveId !== undefined && input.precrawledArchiveId.length > 0) {
        const updateAssetStmt = ctx.db
          .update(assets)
          .set({
            bookmarkId,
            assetType: AssetTypes.LINK_PRECRAWLED_ARCHIVE,
          })
          .where(and(eq(assets.id, input.precrawledArchiveId), eq(assets.userId, ctx.user.id)))
          .returning()
        const [[bookmark], [link], updatedAssets] = await ctx.db.batch([
          insertBookmarkStmt,
          insertLinkStmt,
          updateAssetStmt,
        ])
        const linkedAsset = updatedAssets.at(0)
        return {
          ...bookmark,
          firstCreatedAt: bookmark.dbCreatedAt,
          tags: [],
          assets:
            linkedAsset !== undefined
              ? [
                  {
                    id: linkedAsset.id,
                    assetType: 'precrawledArchive',
                    fileName: linkedAsset.fileName,
                    size: linkedAsset.size,
                  },
                ]
              : [],
          content: {
            type: BookmarkTypes.LINK,
            ...link,
            precrawledArchiveAssetId: input.precrawledArchiveId,
          },
          alreadyExists: false,
        }
      }
      const [[bookmark], [link]] = await ctx.db.batch([insertBookmarkStmt, insertLinkStmt])
      return {
        ...bookmark,
        firstCreatedAt: bookmark.dbCreatedAt,
        tags: [],
        assets: [],
        content: {
          type: BookmarkTypes.LINK,
          ...link,
          precrawledArchiveAssetId: input.precrawledArchiveId,
        },
        alreadyExists: false,
      }
    }
    case BookmarkTypes.TEXT: {
      const [[bookmark], [text]] = await ctx.db.batch([
        insertBookmarkStmt,
        ctx.db
          .insert(bookmarkTexts)
          .values({
            id: bookmarkId,
            text: input.text,
            sourceUrl: input.sourceUrl,
          })
          .returning(),
      ])
      return {
        ...bookmark,
        firstCreatedAt: bookmark.dbCreatedAt,
        tags: [],
        assets: [],
        content: {
          type: BookmarkTypes.TEXT,
          text: text.text ?? '',
          sourceUrl: text.sourceUrl,
        },
        alreadyExists: false,
      }
    }
    case BookmarkTypes.ASSET: {
      const [[bookmark], [asset], updatedAssets] = await ctx.db.batch([
        insertBookmarkStmt,
        ctx.db
          .insert(bookmarkAssets)
          .values({
            id: bookmarkId,
            assetType: input.assetType,
            assetId: input.assetId,
            content: null,
            metadata: null,
            fileName: input.fileName ?? null,
            sourceUrl: input.sourceUrl ?? null,
          })
          .returning(),
        ctx.db
          .update(assets)
          .set({
            bookmarkId,
            assetType: AssetTypes.BOOKMARK_ASSET,
          })
          .where(and(eq(assets.id, input.assetId), eq(assets.userId, ctx.user.id)))
          .returning(),
      ])
      const linkedAsset = updatedAssets.at(0)
      return {
        ...bookmark,
        firstCreatedAt: bookmark.dbCreatedAt,
        tags: [],
        assets:
          linkedAsset !== undefined
            ? [
                {
                  id: linkedAsset.id,
                  assetType: 'bookmarkAsset',
                  fileName: linkedAsset.fileName,
                  size: linkedAsset.size,
                },
              ]
            : [],
        content: {
          type: BookmarkTypes.ASSET,
          assetType: asset.assetType,
          assetId: asset.assetId,
          fileName: asset.fileName,
          sourceUrl: asset.sourceUrl,
          size: linkedAsset?.size ?? null,
          content: asset.content,
        },
        alreadyExists: false,
      }
    }
  }
}

async function enqueueCreatedBookmarkJobs(
  ctx: AuthedContext,
  created: ZBookmark,
  crawlPriority: CreateBookmarkInput['crawlPriority'],
): Promise<void> {
  const config = getServerConfig(ctx.env)
  addLogFields({
    'bookmark.id': created.id,
    'bookmark.type': created.content.type,
  })

  const forceLowPriority = await shouldUseLowPriorityQueues(ctx)
  const shouldUseLowPriority = crawlPriority === 'low' || forceLowPriority

  const enqueueOpts: EnqueueOptions = {
    priority: shouldUseLowPriority ? queuePriority.low : queuePriority.default,
    groupId: ctx.user.id,
  }

  switch (created.content.type) {
    case BookmarkTypes.LINK: {
      const crawlerQueue = shouldUseLowPriority ? LowPriorityCrawlerQueue : LinkCrawlerQueue
      await crawlerQueue.enqueue(ctx.env, { bookmarkId: created.id }, enqueueOpts)
      break
    }
    case BookmarkTypes.TEXT: {
      if (config.embedding.enableAutoIndexing) {
        await EmbeddingsQueue.enqueue(
          ctx.env,
          {
            bookmarkId: created.id,
            type: 'embed',
            runTaggingOnComplete: true,
          },
          enqueueOpts,
        )
      } else {
        await OpenAIQueue.enqueue(ctx.env, { bookmarkId: created.id, type: 'tag' }, enqueueOpts)
      }
      await OpenAIQueue.enqueue(ctx.env, { bookmarkId: created.id, type: 'summarize' }, enqueueOpts)
      break
    }
    case BookmarkTypes.ASSET: {
      await AssetPreprocessingQueue.enqueue(ctx.env, { bookmarkId: created.id, fixMode: false }, enqueueOpts)
      break
    }
    case BookmarkTypes.UNKNOWN:
      break
  }

  await Promise.all([
    RuleEngine.triggerOnEvent(created.userId, created.id, [{ type: 'bookmarkAdded' }], ctx.db, ctx.env, enqueueOpts),
    triggerSearchReindex(ctx.env, created.id, enqueueOpts),
    new WebhooksService(ctx.db, ctx.env).triggerWebhook(created.id, 'created', created.userId, ctx.env, enqueueOpts),
  ])
}

function buildLinkUpdateData(input: UpdateBookmarkInput) {
  const linkUpdateData: Partial<{
    url: string
    description: string | null
    author: string | null
    publisher: string | null
    datePublished: Date | null
    dateModified: Date | null
  }> = {}
  if (input.url !== undefined && input.url.length > 0) {
    linkUpdateData.url = input.url.trim()
  }
  if (input.description !== undefined) {
    linkUpdateData.description = input.description
  }
  if (input.author !== undefined) {
    linkUpdateData.author = input.author
  }
  if (input.publisher !== undefined) {
    linkUpdateData.publisher = input.publisher
  }
  if (input.datePublished !== undefined) {
    linkUpdateData.datePublished = input.datePublished
  }
  if (input.dateModified !== undefined) {
    linkUpdateData.dateModified = input.dateModified
  }
  return linkUpdateData
}

function buildCommonBookmarkUpdateData(input: UpdateBookmarkInput) {
  const commonUpdateData: Partial<{
    title: string | null
    archived: boolean
    favourited: boolean
    note: string | null
    summary: string | null
    createdAt: Date
    modifiedAt: Date
  }> = {
    modifiedAt: new Date(),
  }
  if (input.title !== undefined) {
    commonUpdateData.title = input.title
  }
  if (input.archived !== undefined) {
    commonUpdateData.archived = input.archived
  }
  if (input.favourited !== undefined) {
    commonUpdateData.favourited = input.favourited
  }
  if (input.note !== undefined) {
    commonUpdateData.note = input.note
  }
  if (input.summary !== undefined) {
    commonUpdateData.summary = input.summary
  }
  if (input.createdAt !== undefined) {
    commonUpdateData.createdAt = input.createdAt
  }
  return commonUpdateData
}

async function applyBookmarkUpdate(ctx: AuthedContext, input: UpdateBookmarkInput): Promise<void> {
  const linkUpdateData = buildLinkUpdateData(input)
  const hasLinkUpdate = Object.keys(linkUpdateData).length > 0
  const hasTextUpdate = input.text !== undefined && input.text !== null && input.text.length > 0
  const hasAssetUpdate = input.assetContent !== undefined

  const [existingLink, existingText, existingAsset] = await Promise.all([
    hasLinkUpdate
      ? ctx.db.query.bookmarkLinks.findFirst({ where: eq(bookmarkLinks.id, input.bookmarkId), columns: { id: true } })
      : Promise.resolve(undefined),
    hasTextUpdate
      ? ctx.db.query.bookmarkTexts.findFirst({ where: eq(bookmarkTexts.id, input.bookmarkId), columns: { id: true } })
      : Promise.resolve(undefined),
    hasAssetUpdate
      ? ctx.db.query.bookmarkAssets.findFirst({ where: eq(bookmarkAssets.id, input.bookmarkId), columns: { id: true } })
      : Promise.resolve(undefined),
  ])

  if (hasLinkUpdate && !existingLink) {
    throw badRequest('Attempting to set link attributes for non-link type bookmark')
  }
  if (hasTextUpdate && !existingText) {
    throw badRequest('Attempting to set link attributes for non-text type bookmark')
  }
  if (hasAssetUpdate && !existingAsset) {
    throw badRequest('Attempting to set asset content for non-asset type bookmark')
  }

  const statements = []
  if (hasLinkUpdate) {
    statements.push(ctx.db.update(bookmarkLinks).set(linkUpdateData).where(eq(bookmarkLinks.id, input.bookmarkId)))
  }
  if (hasTextUpdate) {
    statements.push(
      ctx.db.update(bookmarkTexts).set({ text: input.text! }).where(eq(bookmarkTexts.id, input.bookmarkId)),
    )
  }
  if (hasAssetUpdate) {
    statements.push(
      ctx.db.update(bookmarkAssets).set({ content: input.assetContent }).where(eq(bookmarkAssets.id, input.bookmarkId)),
    )
  }

  const commonUpdateData = buildCommonBookmarkUpdateData(input)
  if (Object.keys(commonUpdateData).length > 1 || statements.length > 0) {
    statements.push(
      ctx.db
        .update(bookmarks)
        .set(commonUpdateData)
        .where(and(eq(bookmarks.userId, ctx.user.id), eq(bookmarks.id, input.bookmarkId))),
    )
  }

  if (statements.length > 0) {
    await ctx.db.batch(statements as [(typeof statements)[0], ...typeof statements])
  }
}

interface SearchHitPage {
  hits: { id: string; score: number }[]
  hasMore: boolean
  resultCount: number
}

async function runFullTextSearch(params: {
  ctx: AuthedContext
  parsedQuery: ReturnType<typeof parseSearchQuery>
  getFilterBookmarkIds: () => Promise<string[] | undefined>
  sortOrder: 'asc' | 'desc' | 'relevance'
  searchLimit: number
  searchOffset?: number
}) {
  return searchBookmarksFts(params.ctx.env, {
    userId: params.ctx.user.id,
    query: params.parsedQuery.text,
    filterBookmarkIds: await params.getFilterBookmarkIds(),
    sortOrder: params.sortOrder,
    limit: params.searchLimit,
    offset: params.searchOffset ?? 0,
  })
}

async function runFullTextPage(params: {
  ctx: AuthedContext
  parsedQuery: ReturnType<typeof parseSearchQuery>
  getFilterBookmarkIds: () => Promise<string[] | undefined>
  sortOrder: 'asc' | 'desc' | 'relevance'
  limit: number
  offset: number
}): Promise<SearchHitPage> {
  const resp = await runFullTextSearch({
    ...params,
    searchLimit: params.limit + 1,
    searchOffset: params.offset,
  })
  return {
    hits: resp.hits.slice(0, params.limit).map(hit => ({
      id: hit.id,
      score: hit.score ?? 0,
    })),
    hasMore: resp.hits.length > params.limit,
    resultCount: resp.totalHits ?? resp.hits.length,
  }
}

async function executeBookmarkSearchMode(params: {
  ctx: AuthedContext
  parsedQuery: ReturnType<typeof parseSearchQuery>
  getFilterBookmarkIds: () => Promise<string[] | undefined>
  searchMode: z.infer<typeof zSearchBookmarksRequestSchema>['searchMode']
  sortOrder: 'asc' | 'desc' | 'relevance'
  limit: number
  offset: number
}): Promise<SearchHitPage> {
  if (params.searchMode === 'fts') {
    return runFullTextPage({
      ctx: params.ctx,
      parsedQuery: params.parsedQuery,
      getFilterBookmarkIds: params.getFilterBookmarkIds,
      sortOrder: params.sortOrder,
      limit: params.limit,
      offset: params.offset,
    })
  }

  const degradeToFullText = async (error?: unknown) => {
    addLogFields({ 'search.degraded': true })
    if (error !== undefined && error !== null) {
      const message = error instanceof Error ? error.message : String(error)
      logger.warn(`Hybrid semantic search failed; falling back to full-text search: ${message}`)
    }
    return runFullTextPage({
      ctx: params.ctx,
      parsedQuery: params.parsedQuery,
      getFilterBookmarkIds: params.getFilterBookmarkIds,
      sortOrder: params.sortOrder,
      limit: params.limit,
      offset: params.offset,
    })
  }

  const hasQueryText = params.parsedQuery.text.trim().length > 0
  const embeddingClient = EmbeddingClientFactory.build(params.ctx.env)
  const hasVectorStore = isVectorStoreConfigured(params.ctx.env)

  if (!hasQueryText || embeddingClient === null || !hasVectorStore) {
    if (params.searchMode === 'semantic') {
      throw badRequest(
        hasQueryText
          ? 'Semantic search requires configured embedding and vector store providers'
          : 'Semantic search requires a non-empty text query',
      )
    }
    return degradeToFullText()
  }

  if (params.sortOrder !== 'relevance') {
    throw badRequest('Semantic and hybrid search only support relevance sorting')
  }

  const runSemanticSearch = async (searchLimit: number) => {
    const embeddingResponse = await embeddingClient.generateEmbeddingFromText([params.parsedQuery.text])
    const vector = embeddingResponse.embeddings.at(0)
    if (vector === undefined) {
      throw internalError('Embedding provider returned no query embedding')
    }
    return queryVectors(params.ctx.env, {
      userId: params.ctx.user.id,
      vector,
      filterBookmarkIds: await params.getFilterBookmarkIds(),
      limit: searchLimit,
      rankingScoreThreshold: semanticScoreThreshold,
    })
  }

  if (params.searchMode === 'semantic') {
    const semanticResp = await runSemanticSearch(params.offset + params.limit + 1)
    return {
      hits: semanticResp.hits.slice(params.offset, params.offset + params.limit),
      hasMore: semanticResp.hits.length > params.offset + params.limit,
      resultCount: semanticResp.hits.length,
    }
  }

  const [ftsResult, semanticResult] = await Promise.allSettled([
    runFullTextSearch({
      ctx: params.ctx,
      parsedQuery: params.parsedQuery,
      getFilterBookmarkIds: params.getFilterBookmarkIds,
      sortOrder: 'relevance',
      searchLimit: hybridCandidatesPerSource,
    }),
    runSemanticSearch(hybridCandidatesPerSource),
  ])
  if (ftsResult.status === 'rejected') {
    throw ftsResult.reason
  }
  if (semanticResult.status === 'rejected') {
    return degradeToFullText(semanticResult.reason)
  }

  const fusedHits = reciprocalRankFusion([
    [...ftsResult.value.hits].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
    semanticResult.value.hits,
  ])
  return {
    hits: fusedHits.slice(params.offset, params.offset + params.limit),
    hasMore: fusedHits.length > params.offset + params.limit,
    resultCount: fusedHits.length,
  }
}

export class BareBookmark {
  protected readonly ctx: AuthedContext
  private readonly bareBookmark: ZBareBookmark

  protected constructor(ctx: AuthedContext, bareBookmark: ZBareBookmark) {
    this.ctx = ctx
    this.bareBookmark = bareBookmark
  }

  get id(): string {
    return this.bareBookmark.id
  }

  get createdAt(): Date {
    return this.bareBookmark.createdAt
  }

  get userId(): string {
    return this.bareBookmark.userId
  }

  static async bareFromId(ctx: AuthedContext, bookmarkId: string) {
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
    })

    if (!bookmark) {
      throw notFound('Bookmark not found')
    }

    if (!(await BareBookmark.isAllowedToAccessBookmark(ctx, bookmark))) {
      throw notFound('Bookmark not found')
    }

    return new BareBookmark(ctx, bookmark)
  }

  protected static async isAllowedToAccessBookmark(
    ctx: AuthedContext,
    { id: bookmarkId, userId: bookmarkOwnerId }: { id: string; userId: string },
  ): Promise<boolean> {
    if (bookmarkOwnerId === ctx.user.id) {
      return true
    }
    const bookmarkLists = await List.forBookmark(ctx, bookmarkId)
    return bookmarkLists.some(l => l.canUserView())
  }

  ensureOwnership(): void {
    if (this.bareBookmark.userId !== this.ctx.user.id) {
      throw forbidden('User is not allowed to access resource')
    }
  }
}

export class Bookmark extends BareBookmark {
  private readonly bookmark: ZBookmark

  protected constructor(ctx: AuthedContext, bookmark: ZBookmark) {
    super(ctx, bookmark)
    this.bookmark = bookmark
  }

  private static async toZodSchema(
    bookmark: BookmarkQueryReturnType,
    includeContent: boolean,
    env: LitekeepEnv,
  ): Promise<ZBookmark> {
    const { tagsOnBookmarks: rawTags, link, text, asset, assets: rawAssets, ...rest } = bookmark

    let content: ZBookmarkContent = {
      type: BookmarkTypes.UNKNOWN,
    }
    if (link !== null && link !== undefined) {
      content = {
        type: BookmarkTypes.LINK,
        screenshotAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_SCREENSHOT)?.id,
        pdfAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_PDF)?.id,
        fullPageArchiveAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_FULL_PAGE_ARCHIVE)?.id,
        precrawledArchiveAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_PRECRAWLED_ARCHIVE)?.id,
        imageAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_BANNER_IMAGE)?.id,
        videoAssetId: rawAssets.find(a => a.assetType === AssetTypes.LINK_VIDEO)?.id,
        url: link.url,
        title: link.title,
        description: link.description,
        imageUrl: link.imageUrl,
        favicon: link.favicon,
        htmlContent: includeContent ? await Bookmark.getBookmarkHtmlContent(link, bookmark.userId, env) : null,
        readerViewStatus: link.readerViewStatus,
        readerViewScore: link.readerViewScore,
        preferredPreview: getPreferredLinkPreview({
          readerViewStatus: link.readerViewStatus,
          readerViewReasons: link.readerViewReasons,
          crawlStatusCode: link.crawlStatusCode,
          hasScreenshot: rawAssets.some(a => a.assetType === AssetTypes.LINK_SCREENSHOT),
        }),
        crawledAt: link.crawledAt,
        crawlStatus: link.crawlStatus,
        author: link.author,
        publisher: link.publisher,
        datePublished: link.datePublished,
        dateModified: link.dateModified,
      }
    } else if (text !== null && text !== undefined) {
      content = {
        type: BookmarkTypes.TEXT,
        text: text.text ?? '',
        sourceUrl: text.sourceUrl,
      }
    } else if (asset !== null && asset !== undefined) {
      content = {
        type: BookmarkTypes.ASSET,
        assetType: asset.assetType,
        assetId: asset.assetId,
        fileName: asset.fileName,
        sourceUrl: asset.sourceUrl,
        size: rawAssets.find(a => a.id === asset.assetId)?.size,
        content: includeContent ? asset.content : null,
      }
    }

    return {
      tags: rawTags
        .map(t => ({
          attachedBy: t.attachedBy,
          ...t.tag,
        }))
        .sort((a, b) => (a.attachedBy === 'ai' ? 1 : b.attachedBy === 'ai' ? -1 : 0)),
      content,
      assets: rawAssets.map(a => ({
        id: a.id,
        assetType: mapDBAssetTypeToUserType(a.assetType),
        fileName: a.fileName,
        size: a.size,
      })),
      firstCreatedAt: bookmark.dbCreatedAt,
      ...rest,
    }
  }

  static async fromId(ctx: AuthedContext, bookmarkId: string, includeContent: boolean): Promise<Bookmark> {
    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      with: {
        tagsOnBookmarks: {
          with: { tag: true },
        },
        link: true,
        text: true,
        asset: true,
        assets: true,
      },
    })

    if (!bookmark) {
      throw notFound('Bookmark not found')
    }

    if (!(await BareBookmark.isAllowedToAccessBookmark(ctx, bookmark))) {
      throw notFound('Bookmark not found')
    }
    return Bookmark.fromData(ctx, await Bookmark.toZodSchema(bookmark, includeContent, ctx.env))
  }

  static fromData(ctx: AuthedContext, data: ZBookmark): Bookmark {
    return new Bookmark(ctx, data)
  }

  static async buildDebugInfo(ctx: AuthedContext, bookmarkId: string) {
    assertAdmin(ctx)

    const privacyRedactedAssetTypes = new Set<string>([AssetTypes.USER_UPLOADED, AssetTypes.BOOKMARK_ASSET])

    const bookmark = await ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      with: {
        link: true,
        text: true,
        asset: true,
        tagsOnBookmarks: {
          with: { tag: true },
        },
        assets: true,
      },
    })

    if (!bookmark) {
      throw notFound('Bookmark not found')
    }

    let linkInfo = null
    if (bookmark.link !== null && bookmark.link !== undefined) {
      const htmlContentPreview = await (async () => {
        try {
          const content = await Bookmark.getBookmarkHtmlContent(bookmark.link, bookmark.userId, ctx.env)
          return content !== null && content.length > 0 ? content.substring(0, 1000) : null
        } catch {
          return null
        }
      })()

      linkInfo = {
        url: bookmark.link.url,
        crawlStatus: bookmark.link.crawlStatus ?? ('pending' as const),
        crawlStatusCode: bookmark.link.crawlStatusCode,
        crawledAt: bookmark.link.crawledAt,
        hasHtmlContent: bookmark.link.htmlContent !== null && bookmark.link.htmlContent.length > 0,
        hasContentAsset: bookmark.link.contentAssetId !== null && bookmark.link.contentAssetId.length > 0,
        htmlContentPreview,
      }
    }

    const textInfo =
      bookmark.text !== null && bookmark.text !== undefined
        ? {
            hasText: bookmark.text.text !== null && bookmark.text.text.length > 0,
            sourceUrl: bookmark.text.sourceUrl,
          }
        : null

    const assetInfo =
      bookmark.asset !== null && bookmark.asset !== undefined
        ? {
            assetType: bookmark.asset.assetType,
            hasContent: bookmark.asset.content !== null && bookmark.asset.content.length > 0,
            fileName: bookmark.asset.fileName,
          }
        : null

    const tags = bookmark.tagsOnBookmarks.map(t => ({
      id: t.tag.id,
      name: t.tag.name,
      attachedBy: t.attachedBy,
    }))

    const assetsWithUrls = await Promise.all(
      bookmark.assets.map(async a => {
        const expiresAt = Date.now() + 10 * 60 * 1000
        const url = !privacyRedactedAssetTypes.has(a.assetType)
          ? await Asset.getPublicSignedAssetUrl(a.id, bookmark.userId, expiresAt, ctx.env)
          : null

        return {
          id: a.id,
          assetType: a.assetType,
          size: a.size,
          url,
        }
      }),
    )

    return {
      id: bookmark.id,
      type: bookmark.type,
      source: bookmark.source,
      firstCreatedAt: bookmark.dbCreatedAt,
      createdAt: bookmark.createdAt,
      modifiedAt: bookmark.modifiedAt,
      title: bookmark.title,
      summary: bookmark.summary,
      taggingStatus: bookmark.taggingStatus,
      summarizationStatus: bookmark.summarizationStatus,
      embeddingStatus: bookmark.embeddingStatus,
      userId: bookmark.userId,
      linkInfo,
      textInfo,
      assetInfo,
      tags,
      assets: assetsWithUrls,
    }
  }

  static async loadMulti(
    ctx: AuthedContext,
    input: z.infer<typeof zGetBookmarksRequestSchema> & { ids?: string[] },
  ): Promise<{
    bookmarks: Bookmark[]
    nextCursor: ZCursor | null
  }> {
    if (input.ids && input.ids.length === 0) {
      return { bookmarks: [], nextCursor: null }
    }

    const limit = input.limit ?? (input.ids ? input.ids.length : DEFAULT_NUM_BOOKMARKS_PER_PAGE)
    const { listId, smartListCondition } = await resolveListScope(ctx, input)
    const sq = buildBookmarksSubquery(ctx, input, limit, listId, smartListCondition)

    const contentColumn = (column: AnyColumn) => sql<string | null>`${input.includeContent ? column : sql`NULL`}`
    const results = await ctx.db
      .with(sq)
      .select({
        bookmarksSq: sq._.selectedFields,
        bookmarkLinks: {
          ...getTableColumns(bookmarkLinks),
          htmlContent: contentColumn(bookmarkLinks.htmlContent),
        },
        bookmarkTexts: getTableColumns(bookmarkTexts),
        bookmarkAssets: {
          ...getTableColumns(bookmarkAssets),
          content: contentColumn(bookmarkAssets.content),
        },
      })
      .from(sq)
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, sq.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, sq.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, sq.id))

    const bookmarkIds = results.map(r => r.bookmarksSq.id)
    const [tagRows, assetRows] =
      bookmarkIds.length > 0
        ? await Promise.all([
            ctx.db
              .select({
                bookmarkId: tagsOnBookmarks.bookmarkId,
                attachedBy: tagsOnBookmarks.attachedBy,
                tag: bookmarkTags,
              })
              .from(tagsOnBookmarks)
              .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
              .where(inArray(tagsOnBookmarks.bookmarkId, bookmarkIds)),
            ctx.db
              .select({
                bookmarkId: assets.bookmarkId,
                id: assets.id,
                assetType: assets.assetType,
                fileName: assets.fileName,
                size: assets.size,
              })
              .from(assets)
              .where(inArray(assets.bookmarkId, bookmarkIds)),
          ])
        : [[], []]

    const bookmarksArr = assembleBookmarksFromRows(results, tagRows, assetRows)

    if (input.includeContent) {
      await hydrateLinkHtmlAssets(bookmarksArr, ctx.env)
    }

    sortLoadedBookmarks(bookmarksArr, input.sortOrder)

    let nextCursor = null
    if (bookmarksArr.length > limit) {
      const nextItem = bookmarksArr.pop()!
      nextCursor = {
        id: nextItem.id,
        createdAt: nextItem.createdAt,
      }
    }

    return {
      bookmarks: bookmarksArr.map(b => Bookmark.fromData(ctx, b)),
      nextCursor,
    }
  }

  asZBookmark(): ZBookmark {
    if (this.bookmark.userId === this.ctx.user.id) {
      return this.bookmark
    }

    return {
      ...this.bookmark,
      archived: false,
      favourited: false,
      note: null,
    }
  }

  async asReadableContent(format: ZBookmarkReadableContentFormat): Promise<ZBookmarkReadableContent> {
    let content: string
    switch (this.bookmark.content.type) {
      case BookmarkTypes.LINK: {
        const htmlContent = this.bookmark.content.htmlContent ?? ''
        content = format === 'markdown' ? htmlToMarkdown(htmlContent) : htmlToPlainText(htmlContent)
        break
      }
      case BookmarkTypes.TEXT:
        content = this.bookmark.content.text
        break
      case BookmarkTypes.ASSET:
        content = this.bookmark.content.content ?? ''
        break
      case BookmarkTypes.UNKNOWN:
      default:
        throw internalError('Bookmark has an unknown content type')
    }

    content = content.replace(/\r\n?/g, '\n').trim()
    const contentVersion = `sha256:${await sha256Hex(`${format}\0${content}`)}`

    return {
      bookmarkId: this.bookmark.id,
      bookmarkType: this.bookmark.content.type,
      format,
      content,
      contentVersion,
    }
  }

  async asPublicBookmark(): Promise<ZPublicBookmark> {
    const getPublicSignedAssetUrl = async (assetId: string) =>
      Asset.getPublicSignedAssetUrl(assetId, this.bookmark.userId, getAlignedExpiry(3600, 900), this.ctx.env)

    const getContent = async (content: ZBookmarkContent): Promise<ZPublicBookmark['content']> => {
      switch (content.type) {
        case BookmarkTypes.LINK:
          return {
            type: BookmarkTypes.LINK,
            url: content.url,
          }
        case BookmarkTypes.TEXT:
          return {
            type: BookmarkTypes.TEXT,
            text: content.text,
          }
        case BookmarkTypes.ASSET:
          return {
            type: BookmarkTypes.ASSET,
            assetType: content.assetType,
            assetId: content.assetId,
            assetUrl: await getPublicSignedAssetUrl(content.assetId),
            fileName: content.fileName,
            sourceUrl: content.sourceUrl,
          }
        case BookmarkTypes.UNKNOWN:
        default:
          throw new Error('Unknown bookmark content type')
      }
    }

    const getBannerImageUrl = async (content: ZBookmarkContent): Promise<string | null> => {
      switch (content.type) {
        case BookmarkTypes.LINK: {
          const assetIdOrUrl = getBookmarkLinkAssetIdOrUrl(content)
          if (!assetIdOrUrl) {
            return null
          }
          return assetIdOrUrl.localAsset ? getPublicSignedAssetUrl(assetIdOrUrl.assetId) : assetIdOrUrl.url
        }
        case BookmarkTypes.TEXT:
          return null
        case BookmarkTypes.ASSET:
          switch (content.assetType) {
            case 'image':
              return getPublicSignedAssetUrl(content.assetId)
            case 'pdf': {
              const screenshotAssetId = this.bookmark.assets.find(r => r.assetType === 'assetScreenshot')?.id
              return screenshotAssetId !== undefined && screenshotAssetId.length > 0
                ? getPublicSignedAssetUrl(screenshotAssetId)
                : null
            }
            default: {
              const exhaustiveCheck: never = content.assetType
              void exhaustiveCheck
              return null
            }
          }
        case BookmarkTypes.UNKNOWN:
        default:
          throw new Error('Unknown bookmark content type')
      }
    }

    const [content, bannerImageUrl] = await Promise.all([
      getContent(this.bookmark.content),
      getBannerImageUrl(this.bookmark.content),
    ])

    return {
      id: this.bookmark.id,
      createdAt: this.bookmark.createdAt,
      modifiedAt: this.bookmark.modifiedAt,
      title: getBookmarkTitle(this.bookmark),
      tags: this.bookmark.tags.map(t => t.name),
      content,
      bannerImageUrl,
    }
  }

  static async getBookmarkHtmlContent(
    {
      contentAssetId,
      htmlContent,
    }: {
      contentAssetId: string | null
      htmlContent: string | null
    },
    userId: string,
    env: LitekeepEnv,
  ): Promise<string | null> {
    if (contentAssetId !== null && contentAssetId.length > 0) {
      const asset = await readAsset({
        env,
        userId,
        assetId: contentAssetId,
      })
      return textDecoder.decode(asset.asset)
    }
    if (htmlContent !== null && htmlContent.length > 0) {
      return htmlContent
    }
    return null
  }

  static async getBookmarkPlainTextContent(
    {
      contentAssetId,
      htmlContent,
    }: {
      contentAssetId: string | null
      htmlContent: string | null
    },
    userId: string,
    env: LitekeepEnv,
  ): Promise<string | null> {
    const content = await Bookmark.getBookmarkHtmlContent({ contentAssetId, htmlContent }, userId, env)
    if (content === null || content.length === 0) {
      return null
    }
    return htmlToPlainText(content)
  }

  private async cleanupAssets(): Promise<void> {
    const assetIds = new Set<string>(this.bookmark.assets.map(a => a.id))
    if (this.bookmark.content.type === BookmarkTypes.ASSET) {
      assetIds.add(this.bookmark.content.assetId)
    }
    await Promise.all(
      Array.from(assetIds).map(async assetId =>
        deleteAsset({ env: this.ctx.env, userId: this.bookmark.userId, assetId }),
      ),
    )
  }

  async delete(): Promise<void> {
    this.ensureOwnership()
    const deleted = await this.ctx.db
      .delete(bookmarks)
      .where(and(eq(bookmarks.userId, this.ctx.user.id), eq(bookmarks.id, this.bookmark.id)))
      .returning({ id: bookmarks.id })

    await SearchIndexingQueue.enqueue(
      this.ctx.env,
      {
        bookmarkId: this.bookmark.id,
        type: 'delete',
        userId: this.bookmark.userId,
      },
      { groupId: this.ctx.user.id },
    )
    await EmbeddingsQueue.enqueue(
      this.ctx.env,
      {
        bookmarkId: this.bookmark.id,
        type: 'delete',
        userId: this.bookmark.userId,
      },
      { groupId: this.ctx.user.id },
    )

    await new WebhooksService(this.ctx.db, this.ctx.env).triggerWebhook(
      this.bookmark.id,
      'deleted',
      this.bookmark.userId,
      this.ctx.env,
      {
        groupId: this.ctx.user.id,
      },
    )
    if (deleted.length > 0) {
      await this.cleanupAssets()
    }
  }
}

export const zRecrawlBookmarkSchema = z.object({
  bookmarkId: z.string(),
  archiveFullPage: z.boolean().optional().default(false),
  storePdf: z.boolean().optional().default(false),
})

export const zPreserveOfflineCopySchema = z.object({
  bookmarkId: z.string(),
  kind: z.enum(['fullPageArchive', 'pdf']),
})

export const zUpdateReadingProgressSchema = z.object({
  bookmarkId: z.string(),
  readingProgressOffset: z.number().int().nonnegative(),
  readingProgressAnchor: z.string().max(ANCHOR_TEXT_MAX_LENGTH).nullish(),
  readingProgressPercent: z.number().int().min(0).max(100).nullish(),
})

export const zGetBookmarkSchema = z.object({
  bookmarkId: z.string(),
  includeContent: z.boolean().optional().default(false),
})

export const zGetBookmarkReadableContentSchema = z.object({
  bookmarkId: z.string(),
  format: zBookmarkReadableContentFormatSchema.default('markdown'),
})

export const zUpdateTagsSchema = z.object({
  bookmarkId: z.string(),
  attach: z.array(zManipulatedTagSchema),
  detach: z.array(zManipulatedTagSchema),
})

export const zBulkUpdateBookmarksSchema = z.object({
  bookmarkIds: z.array(z.string()).min(1).max(100),
  archived: z.boolean().optional(),
  favourited: z.boolean().optional(),
})

export const zBulkDeleteBookmarksSchema = z.object({
  bookmarkIds: z.array(z.string()).min(1).max(100),
})

export const zSinglefileIfExistsSchema = z.enum(['skip', 'overwrite', 'overwrite-recrawl', 'append', 'append-recrawl'])

function normalizeCheckUrl(url: string): string {
  const u = new URL(url)
  u.hash = ''
  let pathname = u.pathname
  if (pathname.endsWith('/') && pathname !== '/') {
    pathname = pathname.slice(0, -1)
  }
  u.pathname = pathname
  return u.toString()
}

export const bookmarksService = {
  async createBookmark(
    ctx: AuthedContext,
    rawInput: z.input<typeof zNewBookmarkRequestSchema>,
  ): Promise<ZBookmark & { alreadyExists: boolean }> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'bookmarks.createBookmark',
      windowMs: 60 * 1000,
      maxRequests: 30,
    })
    const input = parseInput(zNewBookmarkRequestSchema, rawInput)

    return runWithRequestEventLog('bookmark.create', ctx, async () => {
      addLogFields({
        'bookmark.type': input.type,
        'bookmark.source': input.source ?? undefined,
        'bookmark.crawl_priority': input.crawlPriority,
        ...(input.type === BookmarkTypes.LINK
          ? {
              'bookmark.url': input.url,
              'bookmark.domain': safeUrlHost(input.url),
              'bookmark.has_precrawled':
                input.precrawledArchiveId !== undefined && input.precrawledArchiveId.length > 0,
            }
          : {}),
        ...(input.type === BookmarkTypes.ASSET ? { 'bookmark.asset_type': input.assetType } : {}),
      })

      if (input.type === BookmarkTypes.LINK) {
        const resaved = await handleExistingLinkBookmark(ctx, input)
        if (resaved !== null) {
          return resaved
        }
      }

      await validateCreateBookmarkAssets(ctx, input)

      const created = await insertCreatedBookmark(ctx, input)
      await enqueueCreatedBookmarkJobs(ctx, created, input.crawlPriority)

      return created
    })
  },

  async createSinglefileBookmark(
    ctx: AuthedContext,
    rawInput: {
      url: string
      assetId: string
      ifexists?: z.input<typeof zSinglefileIfExistsSchema>
    },
  ): Promise<ZBookmark & { alreadyExists: boolean }> {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'readwrite'))
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const ifexists = parseInput(zSinglefileIfExistsSchema.default('skip'), rawInput.ifexists)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.LINK,
      url: rawInput.url,
      precrawledArchiveId: rawInput.assetId,
      source: 'singlefile',
    })

    if (bookmark.alreadyExists) {
      switch (ifexists) {
        case 'skip':
          break
        case 'overwrite-recrawl':
        case 'overwrite': {
          const existingPrecrawledArchiveId = bookmark.assets
            .filter(a => a.assetType === 'precrawledArchive')
            .at(-1)?.id
          if (existingPrecrawledArchiveId !== undefined && existingPrecrawledArchiveId.length > 0) {
            await Asset.replaceAsset(ctx, {
              bookmarkId: bookmark.id,
              oldAssetId: existingPrecrawledArchiveId,
              newAssetId: rawInput.assetId,
            })
          } else {
            await Asset.attachAsset(ctx, {
              bookmarkId: bookmark.id,
              asset: {
                id: rawInput.assetId,
                assetType: 'precrawledArchive',
              },
            })
          }
          if (ifexists === 'overwrite-recrawl') {
            await bookmarksService.recrawlBookmark(ctx, {
              bookmarkId: bookmark.id,
            })
          }
          break
        }
        case 'append-recrawl':
        case 'append': {
          await Asset.attachAsset(ctx, {
            bookmarkId: bookmark.id,
            asset: {
              id: rawInput.assetId,
              assetType: 'precrawledArchive',
            },
          })
          if (ifexists === 'append-recrawl') {
            await bookmarksService.recrawlBookmark(ctx, {
              bookmarkId: bookmark.id,
            })
          }
          break
        }
      }
    }

    return bookmark
  },

  async updateBookmark(
    ctx: AuthedContext,
    rawInput: z.input<typeof zUpdateBookmarksRequestSchema>,
  ): Promise<ZBookmark> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zUpdateBookmarksRequestSchema, rawInput)
    const bare = await BareBookmark.bareFromId(ctx, input.bookmarkId)
    bare.ensureOwnership()

    await applyBookmarkUpdate(ctx, input)

    const updatedBookmark = (await Bookmark.fromId(ctx, input.bookmarkId, false)).asZBookmark()

    if (input.archived !== undefined) {
      logEvent({
        'event.name': 'bookmark.archive',
        'bookmark.id': input.bookmarkId,
        'user.id': ctx.user.id,
        'bookmark.archived': input.archived,
      })
    }
    if (input.favourited !== undefined) {
      logEvent({
        'event.name': 'bookmark.favorite',
        'bookmark.id': input.bookmarkId,
        'user.id': ctx.user.id,
        'bookmark.favourited': input.favourited,
      })
    }

    if (input.favourited === true || input.archived === true) {
      await RuleEngine.triggerOnEvent(
        updatedBookmark.userId,
        input.bookmarkId,
        [
          ...(input.favourited === true ? ['favourited' as const] : []),
          ...(input.archived === true ? ['archived' as const] : []),
        ].map(t => ({ type: t })),
        ctx.db,
        ctx.env,
      )
    }

    await Promise.all([
      triggerSearchReindex(ctx.env, input.bookmarkId, { groupId: ctx.user.id }),
      new WebhooksService(ctx.db, ctx.env).triggerWebhook(input.bookmarkId, 'edited', updatedBookmark.userId, ctx.env, {
        groupId: ctx.user.id,
      }),
    ])

    return updatedBookmark
  },

  async bulkUpdate(
    ctx: AuthedContext,
    rawInput: z.input<typeof zBulkUpdateBookmarksSchema>,
  ): Promise<{ updatedCount: number }> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zBulkUpdateBookmarksSchema, rawInput)
    const updateData: Partial<typeof bookmarks.$inferInsert> = {}
    if (input.archived !== undefined) {
      updateData.archived = input.archived
    }
    if (input.favourited !== undefined) {
      updateData.favourited = input.favourited
    }
    if (Object.keys(updateData).length === 0) {
      throw badRequest('No fields provided to update')
    }

    const updated = await ctx.db
      .update(bookmarks)
      .set({ ...updateData, modifiedAt: new Date() })
      .where(and(eq(bookmarks.userId, ctx.user.id), inArray(bookmarks.id, input.bookmarkIds)))
      .returning({ id: bookmarks.id })

    if (updated.length > 0) {
      const ruleEvents = [
        ...(input.favourited === true ? [{ type: 'favourited' as const }] : []),
        ...(input.archived === true ? [{ type: 'archived' as const }] : []),
      ]
      const webhooks = new WebhooksService(ctx.db, ctx.env)
      await Promise.all(
        updated.flatMap(({ id }) => [
          triggerSearchReindex(ctx.env, id, { groupId: ctx.user.id }),
          webhooks.triggerWebhook(id, 'edited', ctx.user.id, ctx.env, {
            groupId: ctx.user.id,
          }),
          ...(ruleEvents.length > 0 ? [RuleEngine.triggerOnEvent(ctx.user.id, id, ruleEvents, ctx.db, ctx.env)] : []),
        ]),
      )
    }

    return { updatedCount: updated.length }
  },

  async deleteBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await runWithRequestEventLog('bookmark.delete', ctx, async () => {
      addLogFields({ 'bookmark.id': rawInput.bookmarkId })
      const bookmark = await Bookmark.fromId(ctx, rawInput.bookmarkId, false)
      bookmark.ensureOwnership()
      await bookmark.delete()
    })
  },

  async bulkDelete(
    ctx: AuthedContext,
    rawInput: z.input<typeof zBulkDeleteBookmarksSchema>,
  ): Promise<{ deletedCount: number }> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zBulkDeleteBookmarksSchema, rawInput)
    const { bookmarks: loaded } = await Bookmark.loadMulti(ctx, {
      ids: input.bookmarkIds,
      includeContent: false,
      sortOrder: 'desc',
    })
    const owned = loaded.filter(b => b.userId === ctx.user.id)
    await Promise.all(owned.map(async b => b.delete()))
    return { deletedCount: owned.length }
  },

  async recrawlBookmark(ctx: AuthedContext, rawInput: z.input<typeof zRecrawlBookmarkSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'bookmarks.recrawlBookmark',
      windowMs: 30 * 60 * 1000,
      maxRequests: 200,
    })
    const input = parseInput(zRecrawlBookmarkSchema, rawInput)
    const bare = await BareBookmark.bareFromId(ctx, input.bookmarkId)
    bare.ensureOwnership()

    const payload = {
      bookmarkId: input.bookmarkId,
      archiveFullPage: input.archiveFullPage,
      storePdf: input.storePdf,
    }
    await LowPriorityCrawlerQueue.enqueue(ctx.env, payload, {
      groupId: ctx.user.id,
      priority: queuePriority.low,
      idempotencyKey: buildCrawlIdempotencyKey(payload),
    })
    await ctx.db.batch([
      ctx.db.update(bookmarkLinks).set({ crawlStatus: 'pending' }).where(eq(bookmarkLinks.id, input.bookmarkId)),
      ctx.db.update(bookmarks).set({ modifiedAt: new Date() }).where(eq(bookmarks.id, input.bookmarkId)),
    ])
  },

  async preserveOfflineCopy(ctx: AuthedContext, rawInput: z.input<typeof zPreserveOfflineCopySchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'bookmarks.preserveOfflineCopy',
      windowMs: 30 * 60 * 1000,
      maxRequests: 200,
    })
    const input = parseInput(zPreserveOfflineCopySchema, rawInput)
    const bare = await BareBookmark.bareFromId(ctx, input.bookmarkId)
    bare.ensureOwnership()

    const link = await ctx.db.query.bookmarkLinks.findFirst({
      where: eq(bookmarkLinks.id, input.bookmarkId),
      columns: { id: true },
    })
    if (!link) {
      throw badRequest('Offline copies can only be preserved for link bookmarks')
    }
    const payload = {
      bookmarkId: input.bookmarkId,
      archiveFullPage: input.kind === 'fullPageArchive',
      storePdf: input.kind === 'pdf',
      offlineCopiesOnly: true,
    }
    await LowPriorityCrawlerQueue.enqueue(ctx.env, payload, {
      groupId: ctx.user.id,
      priority: queuePriority.low,
      idempotencyKey: buildCrawlIdempotencyKey(payload),
    })
  },

  async preserveVideo(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'bookmarks.preserveVideo',
      windowMs: 30 * 60 * 1000,
      maxRequests: 50,
    })
    const bare = await BareBookmark.bareFromId(ctx, rawInput.bookmarkId)
    bare.ensureOwnership()

    if (!getServerConfig(ctx.env).crawler.downloadVideoOnDemand) {
      throw forbidden('On-demand video downloads are disabled on this server')
    }
    const link = await ctx.db.query.bookmarkLinks.findFirst({
      where: eq(bookmarkLinks.id, rawInput.bookmarkId),
      columns: { url: true },
    })
    if (!link) {
      throw badRequest('Videos can only be preserved for link bookmarks')
    }
    await VideoWorkerQueue.enqueue(
      ctx.env,
      {
        bookmarkId: rawInput.bookmarkId,
        url: link.url,
        onDemand: true,
      },
      {
        groupId: ctx.user.id,
        idempotencyKey: `video:${rawInput.bookmarkId}`,
      },
    )
  },

  async updateReadingProgress(
    ctx: AuthedContext,
    rawInput: z.input<typeof zUpdateReadingProgressSchema>,
  ): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zUpdateReadingProgressSchema, rawInput)
    await BareBookmark.bareFromId(ctx, input.bookmarkId)

    const linkBookmark = await ctx.db.query.bookmarkLinks.findFirst({
      where: eq(bookmarkLinks.id, input.bookmarkId),
      columns: { id: true },
    })
    if (!linkBookmark) {
      throw badRequest('Reading progress can only be saved for link bookmarks')
    }

    await ctx.db
      .insert(userReadingProgress)
      .values({
        bookmarkId: input.bookmarkId,
        userId: ctx.user.id,
        readingProgressOffset: input.readingProgressOffset,
        readingProgressAnchor: input.readingProgressAnchor ?? null,
        readingProgressPercent: input.readingProgressPercent ?? null,
      })
      .onConflictDoUpdate({
        target: [userReadingProgress.bookmarkId, userReadingProgress.userId],
        set: {
          readingProgressOffset: input.readingProgressOffset,
          readingProgressAnchor: input.readingProgressAnchor ?? null,
          readingProgressPercent: input.readingProgressPercent ?? null,
          modifiedAt: new Date(),
        },
      })
  },

  async getReadingProgress(ctx: AuthedContext, rawInput: { bookmarkId: string }) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    await BareBookmark.bareFromId(ctx, rawInput.bookmarkId)

    const progress = await ctx.db.query.userReadingProgress.findFirst({
      where: and(eq(userReadingProgress.bookmarkId, rawInput.bookmarkId), eq(userReadingProgress.userId, ctx.user.id)),
    })
    return {
      readingProgressOffset: progress?.readingProgressOffset ?? null,
      readingProgressAnchor: progress?.readingProgressAnchor ?? null,
      readingProgressPercent: progress?.readingProgressPercent ?? null,
    }
  },

  async getBookmark(ctx: AuthedContext, rawInput: z.input<typeof zGetBookmarkSchema>): Promise<ZBookmark> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    recordBookmarksQueried(ctx)
    const input = parseInput(zGetBookmarkSchema, rawInput)
    const bookmark = await Bookmark.fromId(ctx, input.bookmarkId, input.includeContent)
    return bookmark.asZBookmark()
  },

  async getBookmarkReadableContent(
    ctx: AuthedContext,
    rawInput: z.input<typeof zGetBookmarkReadableContentSchema>,
  ): Promise<ZBookmarkReadableContent> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    recordBookmarksQueried(ctx)
    const input = parseInput(zGetBookmarkReadableContentSchema, rawInput)
    const bookmark = await Bookmark.fromId(ctx, input.bookmarkId, true)
    return bookmark.asReadableContent(input.format)
  },

  async searchBookmarks(ctx: AuthedContext, rawInput: z.input<typeof zSearchBookmarksRequestSchema>) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    recordBookmarksQueried(ctx)
    const input = parseInput(zSearchBookmarksRequestSchema, rawInput)

    if (input.searchMode !== 'fts') {
      await enforceRateLimit(ctx, semanticSearchRateLimitConfig)
    }

    return runWithRequestEventLog('search.query', ctx, async () => {
      addLogFields({
        'search.has_query': input.text.length > 0,
        'search.mode': input.searchMode,
      })

      const limit = input.limit ?? DEFAULT_NUM_BOOKMARKS_PER_PAGE
      const sortOrder = input.sortOrder ?? 'relevance'
      const parsedQuery = parseSearchQuery(input.text)

      const config = getServerConfig(ctx.env)
      if (
        input.searchMode !== 'fts' &&
        (!config.experimentalFeatures.semanticSearch || !config.embedding.enableAutoIndexing)
      ) {
        throw badRequest('Semantic search is not enabled')
      }

      let cachedFilterIdsPromise: Promise<string[] | undefined> | null = null
      const getFilterBookmarkIds = async (): Promise<string[] | undefined> => {
        if (parsedQuery.matcher === undefined) {
          return undefined
        }
        cachedFilterIdsPromise ??= getBookmarkIdsFromMatcher(ctx, parsedQuery.matcher)
        return cachedFilterIdsPromise
      }

      const offset = input.cursor?.offset ?? 0
      const { hits, hasMore, resultCount } = await executeBookmarkSearchMode({
        ctx,
        parsedQuery,
        getFilterBookmarkIds,
        searchMode: input.searchMode,
        sortOrder,
        limit,
        offset,
      })

      addLogFields({ 'search.results_count': resultCount })

      if (hits.length === 0) {
        return { bookmarks: [], nextCursor: null }
      }

      const idToRank = hits.reduce<Record<string, number>>((acc, r) => {
        acc[r.id] = r.score
        return acc
      }, {})

      const { bookmarks: results } = await Bookmark.loadMulti(ctx, {
        ids: hits.map(h => h.id),
        includeContent: input.includeContent,
        sortOrder: 'desc',
      })

      if (sortOrder === 'relevance') {
        results.sort((a, b) => idToRank[b.id] - idToRank[a.id])
      } else if (sortOrder === 'desc') {
        results.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      } else {
        results.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      }

      return {
        bookmarks: results.map(b => b.asZBookmark()),
        nextCursor: hasMore ? { ver: 1 as const, offset: offset + hits.length } : null,
      }
    })
  },

  async checkUrl(ctx: AuthedContext, rawInput: { url: string }): Promise<{ bookmarkId: string | null }> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    let normalizedInput: string
    try {
      normalizedInput = normalizeCheckUrl(rawInput.url)
    } catch {
      throw badRequest('Invalid URL')
    }

    const prefixEnd =
      normalizedInput.slice(0, -1) + String.fromCharCode(normalizedInput.charCodeAt(normalizedInput.length - 1) + 1)

    const results = await ctx.db
      .select({ id: bookmarkLinks.id, url: bookmarkLinks.url })
      .from(bookmarkLinks)
      .leftJoin(bookmarks, eq(bookmarks.id, bookmarkLinks.id))
      .where(
        and(
          eq(bookmarks.userId, ctx.user.id),
          gte(bookmarkLinks.url, normalizedInput),
          lt(bookmarkLinks.url, prefixEnd),
        ),
      )

    if (results.length === 0) {
      return { bookmarkId: null }
    }

    const exactMatch = results.find(r => r.url.length > 0 && normalizeCheckUrl(r.url) === normalizedInput)

    return { bookmarkId: exactMatch?.id ?? null }
  },

  async getBookmarks(ctx: AuthedContext, rawInput: z.input<typeof zGetBookmarksRequestSchema> = {}) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    recordBookmarksQueried(ctx)
    const input = parseInput(zGetBookmarksRequestSchema, rawInput)
    const res = await Bookmark.loadMulti(ctx, input)
    return {
      bookmarks: res.bookmarks.map(b => b.asZBookmark()),
      nextCursor: res.nextCursor,
    }
  },

  async getExportData(ctx: AuthedContext) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    recordBookmarksQueried(ctx)
    const allBookmarks: ZBookmark[] = []
    let cursor: ZCursor | null | undefined = undefined
    for (;;) {
      const page = await Bookmark.loadMulti(ctx, {
        includeContent: false,
        sortOrder: 'desc',
        limit: MAX_NUM_BOOKMARKS_PER_PAGE,
        cursor,
      })
      allBookmarks.push(...page.bookmarks.map(b => b.asZBookmark()))
      if (!page.nextCursor) {
        break
      }
      cursor = page.nextCursor
    }

    const lists = await List.getAllOwned(ctx)
    const rawLists = lists.map(l => l.asZBookmarkList())
    const membershipRows =
      rawLists.length > 0
        ? await ctx.db
            .select({
              bookmarkId: bookmarksInLists.bookmarkId,
              listId: bookmarksInLists.listId,
            })
            .from(bookmarksInLists)
            .where(
              inArray(
                bookmarksInLists.listId,
                rawLists.map(l => l.id),
              ),
            )
        : []

    const bookmarkListMap = new Map<string, string[]>()
    for (const row of membershipRows) {
      const existing = bookmarkListMap.get(row.bookmarkId) ?? []
      existing.push(row.listId)
      bookmarkListMap.set(row.bookmarkId, existing)
    }

    return {
      json: {
        bookmarks: allBookmarks.map(b => toExportFormat(b, bookmarkListMap.get(b.id))),
        lists: rawLists.map(toExportListFormat),
      },
      netscape: toNetscapeFormat(allBookmarks),
    }
  },

  async updateTags(ctx: AuthedContext, rawInput: z.input<typeof zUpdateTagsSchema>) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    const input = parseInput(zUpdateTagsSchema, rawInput)
    const bookmark = await BareBookmark.bareFromId(ctx, input.bookmarkId)
    bookmark.ensureOwnership()

    const fetchTagIdsWithNames = async (
      tagIdentifiers: { tagId?: string; tagName?: string }[],
    ): Promise<{ id: string; name: string }[]> => {
      const tagIds = tagIdentifiers.flatMap(t => (t.tagId !== undefined && t.tagId.length > 0 ? [t.tagId] : []))
      const tagNames = tagIdentifiers.flatMap(t => (t.tagName !== undefined && t.tagName.length > 0 ? [t.tagName] : []))

      const [byIds, byNames] = await Promise.all([
        tagIds.length > 0
          ? ctx.db
              .select({ id: bookmarkTags.id, name: bookmarkTags.name })
              .from(bookmarkTags)
              .where(and(eq(bookmarkTags.userId, ctx.user.id), inArray(bookmarkTags.id, tagIds)))
          : Promise.resolve([]),
        tagNames.length > 0
          ? ctx.db
              .select({ id: bookmarkTags.id, name: bookmarkTags.name })
              .from(bookmarkTags)
              .where(and(eq(bookmarkTags.userId, ctx.user.id), inArray(bookmarkTags.name, tagNames)))
          : Promise.resolve([]),
      ])

      const seen = new Set<string>()
      const results: { id: string; name: string }[] = []
      for (const tag of [...byIds, ...byNames]) {
        if (!seen.has(tag.id)) {
          seen.add(tag.id)
          results.push(tag)
        }
      }
      return results
    }

    const normalizedAttachTags = input.attach.map(tag => ({
      tagId: tag.tagId,
      tagName: tag.tagName !== undefined && tag.tagName.length > 0 ? normalizeTagName(tag.tagName) : undefined,
      attachedBy: tag.attachedBy,
    }))

    const toAddTagNames = normalizedAttachTags.flatMap(i =>
      i.tagName !== undefined && i.tagName.length > 0 ? [i.tagName] : [],
    )

    if (toAddTagNames.length > 0) {
      await ctx.db
        .insert(bookmarkTags)
        .values(toAddTagNames.map(name => ({ name, userId: ctx.user.id })))
        .onConflictDoNothing()
    }

    const [attachTagsWithNames, detachTagsWithNames] = await Promise.all([
      fetchTagIdsWithNames(normalizedAttachTags),
      fetchTagIdsWithNames(input.detach),
    ])

    const tagIdToAttachedBy = new Map<string, 'ai' | 'human'>()
    for (const fetchedTag of attachTagsWithNames) {
      const inputTag = normalizedAttachTags.find(
        t =>
          (t.tagId !== undefined && t.tagId === fetchedTag.id) ||
          (t.tagName !== undefined && t.tagName === fetchedTag.name),
      )
      if (inputTag) {
        tagIdToAttachedBy.set(fetchedTag.id, inputTag.attachedBy)
      }
    }

    const allIdsToAttach = attachTagsWithNames.map(t => t.id)
    const idsToRemove = detachTagsWithNames.map(t => t.id)

    let numChanges = 0
    const tagMutationStatements = []
    if (idsToRemove.length > 0) {
      tagMutationStatements.push(
        ctx.db
          .delete(tagsOnBookmarks)
          .where(and(eq(tagsOnBookmarks.bookmarkId, input.bookmarkId), inArray(tagsOnBookmarks.tagId, idsToRemove)))
          .returning({ tagId: tagsOnBookmarks.tagId }),
      )
    }
    if (allIdsToAttach.length > 0) {
      tagMutationStatements.push(
        ctx.db
          .insert(tagsOnBookmarks)
          .values(
            allIdsToAttach.map(id => ({
              tagId: id,
              bookmarkId: input.bookmarkId,
              attachedBy: tagIdToAttachedBy.get(id) ?? 'human',
            })),
          )
          .onConflictDoNothing()
          .returning({ tagId: tagsOnBookmarks.tagId }),
      )
    }
    if (tagMutationStatements.length > 0) {
      const results = await ctx.db.batch(
        tagMutationStatements as [(typeof tagMutationStatements)[0], ...typeof tagMutationStatements],
      )
      for (const rows of results) {
        numChanges += rows.length
      }
    }
    if (numChanges > 0) {
      await ctx.db
        .update(bookmarks)
        .set({ modifiedAt: new Date() })
        .where(and(eq(bookmarks.id, input.bookmarkId), eq(bookmarks.userId, ctx.user.id)))
    }

    const res = {
      bookmarkId: input.bookmarkId,
      attached: allIdsToAttach,
      detached: idsToRemove,
      numChanges,
    }

    if (res.numChanges > 0) {
      await Promise.allSettled([
        RuleEngine.triggerOnEvent(
          bookmark.userId,
          input.bookmarkId,
          [
            ...res.detached.map(t => ({
              type: 'tagRemoved' as const,
              tagId: t,
            })),
            ...res.attached.map(t => ({
              type: 'tagAdded' as const,
              tagId: t,
            })),
          ],
          ctx.db,
          ctx.env,
        ),
        triggerSearchReindex(ctx.env, input.bookmarkId, { groupId: ctx.user.id }),
        new WebhooksService(ctx.db, ctx.env).triggerWebhook(input.bookmarkId, 'edited', bookmark.userId, ctx.env, {
          groupId: ctx.user.id,
        }),
      ])
    }

    return {
      attached: res.attached,
      detached: res.detached,
    }
  },

  async getBrokenLinks(ctx: AuthedContext) {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'read'))
    const brokenLinkBookmarks = await ctx.db
      .select({
        id: bookmarkLinks.id,
        url: bookmarkLinks.url,
        userTitle: bookmarks.title,
        linkTitle: bookmarkLinks.title,
        crawlStatusCode: bookmarkLinks.crawlStatusCode,
        crawlingStatus: bookmarkLinks.crawlStatus,
        crawledAt: bookmarkLinks.crawledAt,
        createdAt: bookmarks.createdAt,
      })
      .from(bookmarkLinks)
      .leftJoin(bookmarks, eq(bookmarks.id, bookmarkLinks.id))
      .where(
        and(
          eq(bookmarks.userId, ctx.user.id),
          or(
            eq(bookmarkLinks.crawlStatus, 'failure'),
            lt(bookmarkLinks.crawlStatusCode, 200),
            sql`${bookmarkLinks.crawlStatusCode} > 299`,
          ),
        ),
      )

    return {
      bookmarks: brokenLinkBookmarks.map(b => ({
        id: b.id,
        url: b.url,
        title:
          (b.userTitle !== null && b.userTitle.length > 0 ? b.userTitle : null) ??
          (b.linkTitle !== null && b.linkTitle.length > 0 ? b.linkTitle : null),
        isCrawling: b.crawlingStatus === 'pending',
        statusCode: b.crawlStatusCode,
        isCrawlingFailure: b.crawlingStatus === 'failure',
        crawledAt: b.crawledAt,
        createdAt: b.createdAt,
      })),
    }
  },

  async summarizeBookmark(
    ctx: AuthedContext,
    rawInput: { bookmarkId: string },
  ): Promise<{ bookmarkId: string; summary: string }> {
    assertApiKeyScope(ctx, getApiKeyScope('bookmarks', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'bookmarks.summarizeBookmark',
      windowMs: 30 * 60 * 1000,
      maxRequests: 100,
    })
    const bare = await BareBookmark.bareFromId(ctx, rawInput.bookmarkId)
    bare.ensureOwnership()

    return runWithRequestEventLog('bookmark.summarize', ctx, async () => {
      addLogFields({ 'bookmark.id': rawInput.bookmarkId })

      const config = getServerConfig(ctx.env)
      const inferenceClient = InferenceClientFactory.build(ctx.env)
      if (!inferenceClient) {
        throw badRequest('No inference client configured')
      }

      const bookmark = await ctx.db.query.bookmarks.findFirst({
        where: eq(bookmarks.id, rawInput.bookmarkId),
        columns: { type: true },
        with: {
          link: {
            columns: {
              title: true,
              description: true,
              htmlContent: true,
              contentAssetId: true,
              publisher: true,
              author: true,
              url: true,
            },
          },
          text: {
            columns: { text: true },
          },
          asset: {
            columns: { content: true, fileName: true },
          },
        },
      })

      if (!bookmark) {
        throw notFound('Bookmark not found')
      }

      const linkPlainTextContent =
        bookmark.type === BookmarkTypes.LINK && bookmark.link !== null && bookmark.link !== undefined
          ? ((await Bookmark.getBookmarkPlainTextContent(bookmark.link, ctx.user.id, ctx.env)) ?? '')
          : ''

      const bookmarkDetails = buildSummarizationInput(bookmark, linkPlainTextContent)

      if (bookmarkDetails === null || bookmarkDetails.length === 0) {
        throw badRequest('Nothing to summarize for this bookmark')
      }

      const prompts = await ctx.db.query.customPrompts.findMany({
        where: and(eq(customPrompts.userId, ctx.user.id), eq(customPrompts.appliesTo, 'summary')),
        columns: { text: true },
      })

      addLogFields({ 'inference.prompt.custom_count': prompts.length })

      const userSettings = await ctx.db.query.users.findFirst({
        where: eq(users.id, ctx.user.id),
        columns: { inferredTagLang: true },
      })

      const summaryMessages = await buildSummaryMessages(
        userSettings?.inferredTagLang ?? config.inference.inferredTagLang,
        prompts.map(p => p.text),
        bookmarkDetails,
        config.inference.contextLength,
      )

      addLogFields({
        'inference.prompt.size':
          textEncoder.encode(summaryMessages.system).byteLength + textEncoder.encode(summaryMessages.user).byteLength,
      })

      const summary = await inferenceClient.inferFromText(summaryMessages.user, {
        schema: null,
        systemPrompt: summaryMessages.system,
        cacheKey: `litekeep:summary:${ctx.user.id}`,
      })

      if (!summary.response) {
        throw internalError('Failed to summarize bookmark')
      }

      addLogFields({
        'inference.summary.size': textEncoder.encode(summary.response).byteLength,
        'inference.total_tokens': summary.totalTokens,
        'inference.prompt_tokens': summary.promptTokens,
        'inference.cached_tokens': summary.cachedTokens,
      })

      await ctx.db
        .update(bookmarks)
        .set({
          summary: summary.response,
          summarizationStatus: 'success',
        })
        .where(eq(bookmarks.id, rawInput.bookmarkId))

      await Promise.all([
        triggerSearchReindex(ctx.env, rawInput.bookmarkId, { groupId: ctx.user.id }),
        new WebhooksService(ctx.db, ctx.env).triggerWebhook(rawInput.bookmarkId, 'edited', bare.userId, ctx.env, {
          groupId: ctx.user.id,
        }),
      ])

      return {
        bookmarkId: rawInput.bookmarkId,
        summary: summary.response,
      }
    })
  },
}
