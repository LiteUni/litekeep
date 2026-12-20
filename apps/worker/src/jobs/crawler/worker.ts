import type { CrawlContext, CrawlPageResult } from './crawler'
import type { ParseHtmlOutput } from './html/parse-html'
import type { AssetMetadata, ZCrawlLinkRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { EnqueueOptions } from '@liteuni/litekeep-shared/queueing'
import {
  ASSET_TYPES,
  AssetPreprocessingQueue,
  EmbeddingsQueue,
  IMAGE_ASSET_TYPES,
  newAssetId,
  OpenAIQueue,
  QuotaService,
  readAsset,
  saveAsset,
  silentDeleteAsset,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  triggerSearchReindex,
  VideoWorkerQueue,
  WebhooksService,
  zCrawlLinkRequestSchema,
} from '@liteuni/litekeep-core'
import { assets, AssetTypes, bookmarkAssets, bookmarkLinks, bookmarks, users } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq, sql } from 'drizzle-orm'
import { fileTypeFromBuffer } from 'file-type'
import { checkRateLimit } from '../../utils/rate-limit'
import { getBookmarkDetails, markCrawlFailureAndClearPending, replaceAssetStatements } from '../job-utils'
import { readBodyWithLimit, safeFetch } from '../network'
import { archiveHtmlPage } from './archive'
import { downloadAndOptimizeBanner } from './banner'
import { createCrawlLogger, fetchAndParsePage, probeUrlContentTypeAndMetadata } from './crawler'
import { shouldRetryCrawlStatusCode, truncateUrl } from './crawler-utils'
import { extractHtmlTitle, isHumanOnlyInterstitial, isLikelyChallengePage } from './html/interstitials'
import { isDeepPathRedirectedToRoot, resolveMetadata } from './html/metadata-resolver'
import { applyChallengePageAssessment, unavailableReaderViewAssessment } from './html/reader-view-assessment'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

const capturedAssetMeta = {
  screenshot: { label: 'screenshot', contentType: 'image/jpeg', fileName: 'screenshot.jpeg' },
  pdf: { label: 'PDF', contentType: 'application/pdf', fileName: 'page.pdf' },
} as const

interface OldCrawlAssets {
  screenshotAssetId: string | undefined
  pdfAssetId: string | undefined
  imageAssetId: string | undefined
  contentAssetId: string | undefined
}

type StoreHtmlResult =
  | { result: 'stored'; assetId: string; size: number }
  | { result: 'store_inline' }
  | { result: 'not_stored' }

interface StoredAssetInfo {
  assetId: string
  contentType: string
  fileName: string
  size: number
}

function nonEmptyString(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && value.length > 0 ? value : null
}

function parseOptionalDate(date: string | null | undefined): Date | null {
  if (date === undefined || date === null || date.length === 0) {
    return null
  }
  const parsed = new Date(date)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function fileNameFromUrl(rawUrl: string): string {
  const pathname = new URL(rawUrl).pathname
  const idx = pathname.lastIndexOf('/')
  return idx >= 0 ? pathname.slice(idx + 1) : pathname
}

async function saveBytesAsset(
  db: DB,
  ctx: CrawlContext,
  label: string,
  bytes: Uint8Array,
  metadata: AssetMetadata,
): Promise<string | null> {
  let quotaApproved
  try {
    quotaApproved = await QuotaService.checkStorageQuota(db, ctx.userId, bytes.byteLength, ctx.env)
  } catch (error) {
    ctx.log.warn(
      `Skipping ${label} storage due to quota exceeded: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
  const assetId = newAssetId()
  await saveAsset({
    env: ctx.env,
    userId: ctx.userId,
    assetId,
    asset: bytes,
    metadata,
    quotaApproved,
  })
  ctx.log.info(`Stored ${label} as assetId ${assetId} (${bytes.byteLength} bytes)`)
  return assetId
}

async function storeCapturedAsset(
  db: DB,
  ctx: CrawlContext,
  kind: keyof typeof capturedAssetMeta,
  bytes: Uint8Array | undefined,
): Promise<StoredAssetInfo | null> {
  if (!bytes || bytes.byteLength === 0) {
    return null
  }
  const { label, contentType, fileName } = capturedAssetMeta[kind]
  const assetId = await saveBytesAsset(db, ctx, label, bytes, { contentType, fileName })
  return assetId !== null ? { assetId, contentType, fileName, size: bytes.byteLength } : null
}

async function downloadAndStoreBanner(db: DB, ctx: CrawlContext, imageUrl: string) {
  try {
    const banner = await downloadAndOptimizeBanner(ctx.env, imageUrl, ctx.abortSignal)
    if (!banner) {
      return null
    }
    const assetId = await saveBytesAsset(db, ctx, 'banner image', banner.image, { contentType: banner.contentType })
    if (assetId === null) {
      return null
    }
    return { assetId, contentType: banner.contentType, size: banner.image.byteLength }
  } catch (error) {
    ctx.log.error(`Failed to store banner image: ${error instanceof Error ? error.message : String(error)}`)
    ctx.abortSignal.throwIfAborted()
    return null
  }
}

async function downloadAndStoreFile(db: DB, ctx: CrawlContext, url: string, fileType: 'image' | 'pdf') {
  const maxBytes = getServerConfig(ctx.env).maxAssetSizeMb * 1024 * 1024
  try {
    const response = await safeFetch(url, { env: ctx.env, signal: ctx.abortSignal })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Failed to download ${fileType}: ${response.status}`)
    }
    const bytes = await readBodyWithLimit(response, maxBytes)
    const contentType = (await fileTypeFromBuffer(bytes))?.mime
    const isExpectedType =
      fileType === 'pdf'
        ? contentType === ASSET_TYPES.APPLICATION_PDF
        : contentType !== undefined && IMAGE_ASSET_TYPES.has(contentType)
    if (contentType === undefined || !isExpectedType) {
      ctx.log.warn(`Downloaded ${fileType} is actually ${contentType ?? 'unknown'}, skipping`)
      return null
    }
    const assetId = await saveBytesAsset(db, ctx, fileType, bytes, { contentType })
    if (assetId === null) {
      return null
    }
    return { assetId, userId: ctx.userId, contentType, size: bytes.byteLength }
  } catch (error) {
    ctx.log.error(`Failed to download ${fileType}: ${error instanceof Error ? error.message : String(error)}`)
    ctx.abortSignal.throwIfAborted()
    return null
  }
}

async function storeHtmlContent(db: DB, ctx: CrawlContext, htmlContent: string | undefined): Promise<StoreHtmlResult> {
  if (htmlContent === undefined || htmlContent.length === 0) {
    return { result: 'not_stored' }
  }
  const bytes = textEncoder.encode(htmlContent)
  if (bytes.byteLength < getServerConfig(ctx.env).crawler.htmlContentSizeThreshold) {
    return { result: 'store_inline' }
  }
  const assetId = await saveBytesAsset(db, ctx, 'HTML content', bytes, {
    contentType: ASSET_TYPES.TEXT_HTML,
    fileName: null,
  })
  return assetId !== null ? { result: 'stored', assetId, size: bytes.byteLength } : { result: 'not_stored' }
}

async function storeFullPageArchive(
  db: DB,
  ctx: CrawlContext,
  html: string,
  url: string,
  oldAssetId: string | undefined,
): Promise<void> {
  const config = getServerConfig(ctx.env)
  try {
    await QuotaService.checkStorageQuota(db, ctx.userId, 1024, ctx.env)
  } catch (error) {
    ctx.log.warn(`Skipping archival due to quota exceeded: ${error instanceof Error ? error.message : String(error)}`)
    return
  }

  const maxArchiveSizeMb = config.crawler.fullPageArchiveMaxSizeMb
  const maxBytes = maxArchiveSizeMb > 0 ? maxArchiveSizeMb * 1024 * 1024 : undefined
  const archiveBytes = await archiveHtmlPage(html, url, {
    env: ctx.env,
    abortSignal: ctx.abortSignal,
    maxBytes,
  })

  if (maxBytes !== undefined && archiveBytes.byteLength > maxBytes) {
    ctx.log.warn(`Discarding archive (${archiveBytes.byteLength} bytes) exceeding max size`)
    return
  }

  const assetId = await saveBytesAsset(db, ctx, 'full page archive', archiveBytes, {
    contentType: ASSET_TYPES.TEXT_HTML,
    fileName: null,
  })
  if (assetId === null) {
    return
  }

  const statements = replaceAssetStatements(db, oldAssetId, {
    id: assetId,
    bookmarkId: ctx.bookmarkId,
    userId: ctx.userId,
    assetType: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
    contentType: ASSET_TYPES.TEXT_HTML,
    size: archiveBytes.byteLength,
    fileName: null,
  })
  await db.batch(statements as [(typeof statements)[number], ...typeof statements])
  await silentDeleteAsset(ctx.env, ctx.userId, oldAssetId)
}

async function handleAsAssetBookmark(db: DB, ctx: CrawlContext, assetType: 'image' | 'pdf'): Promise<void> {
  const downloaded = await downloadAndStoreFile(db, ctx, ctx.url, assetType)
  if (!downloaded) {
    throw new Error(`[Crawler][${ctx.jobId}] Failed to download required ${assetType} asset`)
  }
  const fileName = fileNameFromUrl(ctx.url)
  await db.batch([
    db.insert(assets).values({
      id: downloaded.assetId,
      bookmarkId: ctx.bookmarkId,
      userId: ctx.userId,
      assetType: AssetTypes.BOOKMARK_ASSET,
      contentType: downloaded.contentType,
      size: downloaded.size,
      fileName,
    }),
    db.insert(bookmarkAssets).values({
      id: ctx.bookmarkId,
      assetType,
      assetId: downloaded.assetId,
      content: null,
      fileName,
      sourceUrl: ctx.url,
    }),
    db.update(bookmarks).set({ type: BookmarkTypes.ASSET }).where(eq(bookmarks.id, ctx.bookmarkId)),
    db.delete(bookmarkLinks).where(eq(bookmarkLinks.id, ctx.bookmarkId)),
  ])

  await AssetPreprocessingQueue.enqueue(
    ctx.env,
    { bookmarkId: ctx.bookmarkId, fixMode: false },
    { groupId: ctx.userId },
  )
}

async function writeProbeMetadata(db: DB, ctx: CrawlContext, metadata: ParseHtmlOutput['metadata']): Promise<void> {
  const title = nonEmptyString(metadata.title)
  const description = nonEmptyString(metadata.description)
  const logo = nonEmptyString(metadata.logo)
  const rawImage = nonEmptyString(metadata.image)
  const image = rawImage !== null && !rawImage.startsWith('data:') ? rawImage : null
  if (title === null && description === null && image === null && logo === null) {
    return
  }
  await db
    .update(bookmarkLinks)
    .set({
      ...(title !== null ? { title: sql`COALESCE(NULLIF(${bookmarkLinks.title}, ''), ${title})` } : {}),
      ...(description !== null
        ? { description: sql`COALESCE(NULLIF(${bookmarkLinks.description}, ''), ${description})` }
        : {}),
      ...(image !== null ? { imageUrl: sql`COALESCE(NULLIF(${bookmarkLinks.imageUrl}, ''), ${image})` } : {}),
      ...(logo !== null ? { favicon: sql`COALESCE(NULLIF(${bookmarkLinks.favicon}, ''), ${logo})` } : {}),
      probeMetadataAt: new Date(),
    })
    .where(eq(bookmarkLinks.id, ctx.bookmarkId))
}

async function loadStoredProbeMetadata(db: DB, ctx: CrawlContext): Promise<ParseHtmlOutput['metadata'] | null> {
  const row = await db.query.bookmarkLinks.findFirst({
    where: eq(bookmarkLinks.id, ctx.bookmarkId),
    columns: {
      title: true,
      description: true,
      imageUrl: true,
      favicon: true,
      author: true,
      publisher: true,
      datePublished: true,
      dateModified: true,
    },
  })
  if (!row) {
    return null
  }
  return {
    title: row.title,
    description: row.description,
    image: row.imageUrl,
    logo: row.favicon,
    author: row.author,
    publisher: row.publisher,
    datePublished: row.datePublished?.toISOString() ?? null,
    dateModified: row.dateModified?.toISOString() ?? null,
  }
}

async function persistLinkMetadata(
  db: DB,
  bookmarkId: string,
  meta: ReturnType<typeof resolveMetadata>,
  statusCode: number | null,
  renderBlocked: boolean,
): Promise<void> {
  const imageUrl =
    meta.image !== null && meta.image !== undefined && meta.image.startsWith('data:') ? null : (meta.image ?? null)
  const datePublished = parseOptionalDate(meta.datePublished)
  const dateModified = parseOptionalDate(meta.dateModified)

  if (!renderBlocked) {
    await db
      .update(bookmarkLinks)
      .set({
        title: meta.title,
        description: meta.description,
        imageUrl,
        favicon: meta.logo,
        crawlStatusCode: statusCode,
        author: meta.author,
        publisher: meta.publisher,
        datePublished,
        dateModified,
      })
      .where(eq(bookmarkLinks.id, bookmarkId))
    return
  }

  const title = nonEmptyString(meta.title)
  const description = nonEmptyString(meta.description)
  const normalizedImageUrl = nonEmptyString(imageUrl)
  const favicon = nonEmptyString(meta.logo)
  const author = nonEmptyString(meta.author)
  const publisher = nonEmptyString(meta.publisher)

  const payload: Partial<typeof bookmarkLinks.$inferInsert> = {
    ...(statusCode !== null ? { crawlStatusCode: statusCode } : {}),
    ...(title !== null ? { title } : {}),
    ...(description !== null ? { description } : {}),
    ...(normalizedImageUrl !== null ? { imageUrl: normalizedImageUrl } : {}),
    ...(favicon !== null ? { favicon } : {}),
    ...(author !== null ? { author } : {}),
    ...(publisher !== null ? { publisher } : {}),
    ...(datePublished !== null ? { datePublished } : {}),
    ...(dateModified !== null ? { dateModified } : {}),
  }

  await db.update(bookmarkLinks).set(payload).where(eq(bookmarkLinks.id, bookmarkId))
}

type BatchItem = Parameters<DB['batch']>[0][number]

function buildHtmlCommitStatements(
  db: DB,
  ctx: CrawlContext,
  params: {
    discardBlockedContent: boolean
    previouslyCrawled: boolean
    finalReaderViewAssessment: ParseHtmlOutput['readerViewAssessment']
    htmlContentAssetInfo: StoreHtmlResult
    readableContent: ParseHtmlOutput['readableContent']
    oldContentAssetId: string | undefined
  },
): { statements: BatchItem[]; assetIdsToDelete: (string | undefined)[] } {
  const {
    discardBlockedContent,
    previouslyCrawled,
    finalReaderViewAssessment,
    htmlContentAssetInfo,
    readableContent,
    oldContentAssetId,
  } = params
  const readerViewFields = {
    readerViewStatus: finalReaderViewAssessment?.status ?? null,
    readerViewScore: finalReaderViewAssessment?.score ?? null,
    readerViewReasons: finalReaderViewAssessment?.reasons ?? null,
    readerViewClassifierVersion: finalReaderViewAssessment?.classifierVersion ?? null,
  }

  if (discardBlockedContent) {
    return {
      statements: [
        db
          .update(bookmarkLinks)
          .set(
            previouslyCrawled
              ? { crawledAt: new Date() }
              : {
                  crawledAt: new Date(),
                  htmlContent: null,
                  contentAssetId: null,
                  ...readerViewFields,
                },
          )
          .where(eq(bookmarkLinks.id, ctx.bookmarkId)),
      ],
      assetIdsToDelete: [],
    }
  }

  const inlineHtmlContent = htmlContentAssetInfo.result === 'store_inline' ? (readableContent?.content ?? null) : null
  const contentAssetId = htmlContentAssetInfo.result === 'stored' ? htmlContentAssetInfo.assetId : null
  const statements: BatchItem[] = [
    db
      .update(bookmarkLinks)
      .set({
        crawledAt: new Date(),
        htmlContent: inlineHtmlContent,
        contentAssetId,
        ...readerViewFields,
      })
      .where(eq(bookmarkLinks.id, ctx.bookmarkId)),
  ]
  const assetIdsToDelete: (string | undefined)[] = []

  if (htmlContentAssetInfo.result === 'stored') {
    statements.push(
      ...replaceAssetStatements(db, oldContentAssetId, {
        id: htmlContentAssetInfo.assetId,
        bookmarkId: ctx.bookmarkId,
        userId: ctx.userId,
        assetType: AssetTypes.LINK_HTML_CONTENT,
        contentType: ASSET_TYPES.TEXT_HTML,
        size: htmlContentAssetInfo.size,
        fileName: null,
      }),
    )
    assetIdsToDelete.push(oldContentAssetId)
  } else if (oldContentAssetId !== undefined) {
    statements.push(db.delete(assets).where(eq(assets.id, oldContentAssetId)))
    assetIdsToDelete.push(oldContentAssetId)
  }

  return { statements, assetIdsToDelete }
}

function buildMediaCommitStatements(
  db: DB,
  ctx: CrawlContext,
  params: {
    renderBlocked: boolean
    screenshotAssetInfo: StoredAssetInfo | null
    pdfAssetInfo: StoredAssetInfo | null
    banner: { assetId: string; contentType: string; size: number } | null
    oldAssets: OldCrawlAssets
  },
): { statements: BatchItem[]; assetIdsToDelete: (string | undefined)[] } {
  const { renderBlocked, screenshotAssetInfo, pdfAssetInfo, banner, oldAssets } = params
  const statements: BatchItem[] = []
  const assetIdsToDelete: (string | undefined)[] = []

  const appendReplacement = (
    oldId: string | undefined,
    info: { assetId: string; contentType: string; size: number; fileName?: string },
    assetType: typeof AssetTypes.LINK_SCREENSHOT | typeof AssetTypes.LINK_PDF | typeof AssetTypes.LINK_BANNER_IMAGE,
  ) => {
    statements.push(
      ...replaceAssetStatements(db, oldId, {
        id: info.assetId,
        bookmarkId: ctx.bookmarkId,
        userId: ctx.userId,
        assetType,
        contentType: info.contentType,
        size: info.size,
        ...(info.fileName !== undefined ? { fileName: info.fileName } : {}),
      }),
    )
    assetIdsToDelete.push(oldId)
  }

  if (renderBlocked) {
    assetIdsToDelete.push(screenshotAssetInfo?.assetId, pdfAssetInfo?.assetId)
  } else {
    if (screenshotAssetInfo !== null) {
      appendReplacement(oldAssets.screenshotAssetId, screenshotAssetInfo, AssetTypes.LINK_SCREENSHOT)
    }
    if (pdfAssetInfo !== null) {
      appendReplacement(oldAssets.pdfAssetId, pdfAssetInfo, AssetTypes.LINK_PDF)
    }
  }

  if (banner !== null) {
    appendReplacement(oldAssets.imageAssetId, banner, AssetTypes.LINK_BANNER_IMAGE)
  }

  return { statements, assetIdsToDelete }
}

async function commitCrawledPageData(
  db: DB,
  ctx: CrawlContext,
  params: {
    page: CrawlPageResult
    parsed: ParseHtmlOutput
    probeMetadata: ParseHtmlOutput['metadata'] | null
    previouslyCrawled: boolean
    oldAssets: OldCrawlAssets
  },
): Promise<{ renderBlocked: boolean }> {
  const { page, parsed, probeMetadata, previouslyCrawled, oldAssets } = params
  const config = getServerConfig(ctx.env)

  const adapterProvidedContent = parsed.contentProvidedByAdapter === true
  const renderIsChallengePage =
    isLikelyChallengePage({ title: parsed.metadata.title, htmlContent: page.htmlContent }) ||
    isLikelyChallengePage({ title: extractHtmlTitle(page.htmlContent) })
  const renderBlocked = shouldRetryCrawlStatusCode(page.statusCode) || renderIsChallengePage
  const discardBlockedContent = renderBlocked && !adapterProvidedContent
  const renderRedirectedToRoot = isDeepPathRedirectedToRoot(ctx.url, page.url)

  const meta = resolveMetadata(parsed.metadata, probeMetadata, renderBlocked || renderRedirectedToRoot, {
    discardRender: discardBlockedContent,
  })
  const finalReaderViewAssessment = discardBlockedContent
    ? applyChallengePageAssessment(unavailableReaderViewAssessment(), true)
    : parsed.readerViewAssessment

  await persistLinkMetadata(db, ctx.bookmarkId, meta, page.statusCode, renderBlocked)

  const readableContent = discardBlockedContent ? null : parsed.readableContent
  const bannerSourceImage = nonEmptyString(meta.image)

  const [screenshotAssetInfo, pdfAssetInfo, htmlContentAssetInfo, banner] = await Promise.all([
    storeCapturedAsset(db, ctx, 'screenshot', page.screenshot),
    storeCapturedAsset(db, ctx, 'pdf', page.pdf),
    discardBlockedContent
      ? Promise.resolve<StoreHtmlResult>({ result: 'store_inline' })
      : storeHtmlContent(db, ctx, readableContent?.content),
    bannerSourceImage !== null && config.crawler.downloadBannerImage
      ? downloadAndStoreBanner(db, ctx, bannerSourceImage)
      : Promise.resolve(null),
  ])

  const htmlCommit = buildHtmlCommitStatements(db, ctx, {
    discardBlockedContent,
    previouslyCrawled,
    finalReaderViewAssessment,
    htmlContentAssetInfo,
    readableContent,
    oldContentAssetId: oldAssets.contentAssetId,
  })
  const mediaCommit = buildMediaCommitStatements(db, ctx, {
    renderBlocked,
    screenshotAssetInfo,
    pdfAssetInfo,
    banner,
    oldAssets,
  })
  const statements = [...htmlCommit.statements, ...mediaCommit.statements]
  const assetIdsToDelete = [...htmlCommit.assetIdsToDelete, ...mediaCommit.assetIdsToDelete]

  try {
    await db.batch(statements as [BatchItem, ...BatchItem[]])
  } catch (error) {
    await Promise.all([
      silentDeleteAsset(ctx.env, ctx.userId, screenshotAssetInfo?.assetId),
      silentDeleteAsset(ctx.env, ctx.userId, pdfAssetInfo?.assetId),
      htmlContentAssetInfo.result === 'stored'
        ? silentDeleteAsset(ctx.env, ctx.userId, htmlContentAssetInfo.assetId)
        : Promise.resolve(),
      silentDeleteAsset(ctx.env, ctx.userId, banner?.assetId),
    ])
    throw error
  }

  await Promise.all(assetIdsToDelete.map(async id => silentDeleteAsset(ctx.env, ctx.userId, id)))
  return { renderBlocked }
}

async function enqueuePostCrawlJobs(db: DB, ctx: CrawlContext, request: ZCrawlLinkRequest): Promise<void> {
  const config = getServerConfig(ctx.env)
  const enqueueOpts: EnqueueOptions = { groupId: ctx.userId }

  if (request.runInference !== false) {
    if (config.embedding.enableAutoIndexing) {
      await EmbeddingsQueue.enqueue(
        ctx.env,
        { bookmarkId: ctx.bookmarkId, type: 'embed', runTaggingOnComplete: true },
        enqueueOpts,
      )
    } else {
      await OpenAIQueue.enqueue(ctx.env, { bookmarkId: ctx.bookmarkId, type: 'tag' }, enqueueOpts)
    }
    await OpenAIQueue.enqueue(ctx.env, { bookmarkId: ctx.bookmarkId, type: 'summarize' }, enqueueOpts)
  }

  await triggerSearchReindex(ctx.env, ctx.bookmarkId, enqueueOpts)

  if (config.crawler.downloadVideo) {
    await VideoWorkerQueue.enqueue(ctx.env, { bookmarkId: ctx.bookmarkId, url: ctx.url }, enqueueOpts)
  }

  const webhookService = new WebhooksService(db, ctx.env)
  await webhookService.triggerWebhook(ctx.bookmarkId, 'crawled', ctx.userId, ctx.env, enqueueOpts)
}

type BookmarkCrawlDetails = Awaited<ReturnType<typeof getBookmarkDetails>>

async function assertDomainWithinRateLimit(
  env: LitekeepEnv,
  url: string,
  config: ReturnType<typeof getServerConfig>,
): Promise<void> {
  if (!config.crawler.domainRatelimiting) {
    return
  }
  const hostname = new URL(url).hostname
  const rateLimit = await checkRateLimit(
    env,
    {
      name: 'domain-ratelimit',
      maxRequests: config.crawler.domainRatelimiting.maxRequests,
      windowMs: config.crawler.domainRatelimiting.windowMs,
    },
    hostname,
  )
  if (!rateLimit.allowed) {
    throw new Error(`Domain "${hostname}" is rate limited`)
  }
}

async function runOfflineCopiesCrawl(
  db: DB,
  ctx: CrawlContext,
  request: ZCrawlLinkRequest,
  details: BookmarkCrawlDetails,
): Promise<void> {
  const hasPrecrawled = details.precrawledArchiveAssetId !== undefined && details.precrawledArchiveAssetId.length > 0
  const archiveFullPage = request.archiveFullPage === true && !hasPrecrawled
  if (request.storePdf !== true && !archiveFullPage) {
    return
  }
  const page = await fetchAndParsePage(ctx, {
    forceStorePdf: request.storePdf === true,
    skipParseOnRetryableStatus: true,
    skipScreenshot: true,
    skipPdf: request.storePdf !== true,
    skipParse: true,
  })
  const pageTitle = extractHtmlTitle(page.htmlContent)
  const retryableStatus = shouldRetryCrawlStatusCode(page.statusCode)
  if (!retryableStatus && isHumanOnlyInterstitial(pageTitle, page.htmlContent)) {
    return
  }
  if (retryableStatus || isLikelyChallengePage({ title: pageTitle, htmlContent: page.htmlContent })) {
    throw new Error(`Page looks blocked (status ${page.statusCode})`)
  }
  if (request.storePdf === true && page.pdf) {
    const pdfAssetInfo = await storeCapturedAsset(db, ctx, 'pdf', page.pdf)
    if (pdfAssetInfo) {
      const statements = replaceAssetStatements(db, details.pdfAssetId, {
        id: pdfAssetInfo.assetId,
        bookmarkId: ctx.bookmarkId,
        userId: ctx.userId,
        assetType: AssetTypes.LINK_PDF,
        contentType: pdfAssetInfo.contentType,
        size: pdfAssetInfo.size,
        fileName: pdfAssetInfo.fileName,
      })
      await db.batch(statements as [(typeof statements)[number], ...typeof statements])
      await silentDeleteAsset(ctx.env, ctx.userId, details.pdfAssetId)
    }
  }
  if (archiveFullPage) {
    await storeFullPageArchive(db, ctx, page.htmlContent, page.url, details.fullPageArchiveAssetId)
  }
}

async function handleProbeAssetBookmark(db: DB, ctx: CrawlContext, contentType: string | null): Promise<boolean> {
  if (contentType === ASSET_TYPES.APPLICATION_PDF) {
    await handleAsAssetBookmark(db, ctx, 'pdf')
    await db.update(bookmarkLinks).set({ crawlStatus: 'success' }).where(eq(bookmarkLinks.id, ctx.bookmarkId))
    return true
  }
  if (contentType !== null && IMAGE_ASSET_TYPES.has(contentType) && SUPPORTED_UPLOAD_ASSET_TYPES.has(contentType)) {
    await handleAsAssetBookmark(db, ctx, 'image')
    await db.update(bookmarkLinks).set({ crawlStatus: 'success' }).where(eq(bookmarkLinks.id, ctx.bookmarkId))
    return true
  }
  return false
}

async function runFullCrawl(
  db: DB,
  ctx: CrawlContext,
  request: ZCrawlLinkRequest,
  details: BookmarkCrawlDetails,
  options: { attempt: number; numRetriesLeft: number; config: ReturnType<typeof getServerConfig> },
): Promise<void> {
  const { attempt, numRetriesLeft, config } = options
  const hasPrecrawled = details.precrawledArchiveAssetId !== undefined && details.precrawledArchiveAssetId.length > 0
  const reuseProbeMetadata = attempt > 0 && details.probeMetadataAt !== null
  const probe = hasPrecrawled
    ? { contentType: ASSET_TYPES.TEXT_HTML, metadata: null }
    : await probeUrlContentTypeAndMetadata(ctx, { skipMetadataExtraction: reuseProbeMetadata })

  if (await handleProbeAssetBookmark(db, ctx, probe.contentType)) {
    return
  }

  const probeMetadata = reuseProbeMetadata ? await loadStoredProbeMetadata(db, ctx) : probe.metadata
  if (!reuseProbeMetadata && probeMetadata) {
    await writeProbeMetadata(db, ctx, probeMetadata).catch(error => {
      ctx.log.warn(`Failed to write early probe metadata: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const precrawledHtml = hasPrecrawled
    ? textDecoder.decode(
        (await readAsset({ env: ctx.env, userId: ctx.userId, assetId: details.precrawledArchiveAssetId! })).asset,
      )
    : undefined

  const page = await fetchAndParsePage(ctx, {
    forceStorePdf: request.storePdf === true,
    precrawledHtml,
    skipParseOnRetryableStatus: numRetriesLeft > 0,
  })

  if (shouldRetryCrawlStatusCode(page.statusCode) && numRetriesLeft > 0) {
    throw new Error(`Received retryable status code ${page.statusCode}`)
  }
  if (!page.parsed) {
    throw new Error(`Page ${truncateUrl(ctx.url)} was not parsed`)
  }

  const { renderBlocked } = await commitCrawledPageData(db, ctx, {
    page,
    parsed: page.parsed,
    probeMetadata,
    previouslyCrawled: details.crawledAt !== null,
    oldAssets: {
      screenshotAssetId: details.screenshotAssetId,
      pdfAssetId: details.pdfAssetId,
      imageAssetId: details.imageAssetId,
      contentAssetId: details.contentAssetId,
    },
  })

  await enqueuePostCrawlJobs(db, ctx, request)

  if (!hasPrecrawled && !renderBlocked && (config.crawler.fullPageArchive || request.archiveFullPage === true)) {
    await storeFullPageArchive(db, ctx, page.htmlContent, page.url, details.fullPageArchiveAssetId)
  }

  await db.update(bookmarkLinks).set({ crawlStatus: 'success' }).where(eq(bookmarkLinks.id, ctx.bookmarkId))
}

export async function runCrawlerJob(
  env: LitekeepEnv,
  db: DB,
  rawPayload: ZCrawlLinkRequest,
  options: { attempt?: number; maxRetries?: number } = {},
): Promise<void> {
  const parsedRequest = zCrawlLinkRequestSchema.safeParse(rawPayload)
  if (!parsedRequest.success) {
    createCrawlLogger('invalid').error(`Malformed crawl job request: ${parsedRequest.error.toString()}`)
    return
  }

  const request = parsedRequest.data
  const attempt = options.attempt ?? 0
  const maxRetries = options.maxRetries ?? 5
  const numRetriesLeft = Math.max(maxRetries - attempt, 0)
  const jobId = `${request.bookmarkId}:${attempt}`
  const log = createCrawlLogger(jobId)
  const config = getServerConfig(env)

  try {
    const details = await getBookmarkDetails(db, request.bookmarkId)
    const userRow = await db.query.users.findFirst({
      where: eq(users.id, details.userId),
      columns: { browserCrawlingEnabled: true },
    })
    if (!userRow) {
      throw new Error(`User ${details.userId} not found`)
    }

    const ctx: CrawlContext = {
      env,
      jobId,
      bookmarkId: request.bookmarkId,
      userId: details.userId,
      url: details.url,
      abortSignal: AbortSignal.timeout(config.crawler.jobTimeoutSec * 1000),
      browserCrawlingEnabled: userRow.browserCrawlingEnabled !== false,
      log,
    }

    await assertDomainWithinRateLimit(env, ctx.url, config)

    if (request.offlineCopiesOnly) {
      await runOfflineCopiesCrawl(db, ctx, request, details)
      return
    }

    await runFullCrawl(db, ctx, request, details, { attempt, numRetriesLeft, config })
  } catch (error) {
    if (numRetriesLeft === 0 && request.offlineCopiesOnly !== true) {
      await markCrawlFailureAndClearPending(db, request.bookmarkId).catch(() => undefined)
    }
    throw error
  }
}
