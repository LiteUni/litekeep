// Crawler worker organized bottom-up: storage and step helpers first, then runCrawler and CrawlerWorker
// Everything touching target websites goes through Crawler (crawler/common.ts); this module reads/writes DB and asset storage

import type { CrawlContext, Crawler, UrlProbeResult } from './crawler/common'
import type { ParseSubprocessOutput } from './utils/html/parseHtmlSubprocessIpc'
import type { AssetMetadata, ZCrawlLinkRequest } from '@liteuni/litekeep-core'
import type { DequeuedJob, DequeuedJobError, EnqueueOptions, Queue } from '@liteuni/litekeep-shared/queueing'
import { Buffer } from 'node:buffer'
import { promises as fs } from 'node:fs'
import * as fsSync from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  addLogFields,
  ASSET_TYPES,
  AssetPreprocessingQueue,
  EmbeddingsQueue,
  getAssetSize,
  IMAGE_ASSET_TYPES,
  newAssetId,
  OpenAIQueue,
  QuotaService,
  readAsset,
  saveAsset,
  saveAssetFromFile,
  setSpanAttributes,
  silentDeleteAsset,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  triggerSearchReindex,
  VideoWorkerQueue,
  WebhooksService,
  zCrawlLinkRequestSchema,
} from '@liteuni/litekeep-core'
import { db } from '@liteuni/litekeep-db'
import { assets, AssetTypes, bookmarkAssets, bookmarkLinks, bookmarks, users } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getQueueClient, QueueRetryAfterError } from '@liteuni/litekeep-shared/queueing'
import { getRateLimitClient } from '@liteuni/litekeep-shared/ratelimiting'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { tryCatch } from '@liteuni/litekeep-shared/utils/try-catch'
import { and, eq, sql } from 'drizzle-orm'
import { fileTypeFromFile } from 'file-type'
import { bookmarkCrawlLatencyHistogram, crawlerStatusCodeCounter, workerStatsCounter } from '../metrics'
import { getBookmarkDomain, selectRunProxies } from '../network'
import { abortRace, raceWith } from '../utils'
import { withWorkerEventLog, withWorkerTracing } from '../workerTracing'
import { getBookmarkDetails, updateAsset } from '../workerUtils'
import { CAPTURED_ASSETS, crawlLogger, span, traced } from './crawler/common'
import { localCrawler } from './crawler/localCrawler'
import { remoteCrawler } from './crawler/remoteCrawler'
import { getGlobalBrowser } from './utils/browser'
import { redactUrlCredentials, shouldRetryCrawlStatusCode, truncateUrl } from './utils/crawlerUtils'
import { extractHtmlTitle, isHumanOnlyInterstitial, isLikelyChallengePage } from './utils/html/interstitials'
import { isDeepPathRedirectedToRoot, resolveMetadata } from './utils/html/metadataResolver'
import { applyChallengePageAssessment, unavailableReaderViewAssessment } from './utils/html/readerViewAssessment'

const crawler: Crawler =
  serverConfig.sandbox.url !== undefined && serverConfig.sandbox.url.length > 0 ? remoteCrawler : localCrawler

function nonEmptyString(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && value.length > 0 ? value : null
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// ---------------------------------------------------------------------------
// Asset storage: screenshots, PDFs, images, HTML content, archives
// ---------------------------------------------------------------------------

/**
 * Saves the buffer as a new asset if it fits in the user's storage quota.
 * Returns the new asset's id, or null (logged) when over quota.
 */
async function saveBufferAsset(
  ctx: CrawlContext,
  label: string,
  asset: Buffer,
  metadata: AssetMetadata,
): Promise<string | null> {
  const { data: quotaApproved, error: quotaError } = await tryCatch(
    QuotaService.checkStorageQuota(db, ctx.userId, asset.byteLength),
  )
  if (quotaError) {
    ctx.log.warn(`Skipping ${label} storage due to quota exceeded: ${quotaError.message}`)
    return null
  }
  const assetId = newAssetId()
  await saveAsset({
    userId: ctx.userId,
    assetId,
    metadata,
    asset,
    quotaApproved,
  })
  ctx.log.info(`Stored the ${label} as assetId: ${assetId} (${asset.byteLength} bytes)`)
  return assetId
}

/** Stores a screenshot or PDF captured from the page, if within quota. */
async function storeCapturedAsset(ctx: CrawlContext, kind: keyof typeof CAPTURED_ASSETS, data: Buffer | undefined) {
  const { storeSpanName, label, contentType, fileName } = CAPTURED_ASSETS[kind]
  return span(storeSpanName, async () => {
    setSpanAttributes({ 'asset.size': data?.byteLength ?? 0 })
    if (!data) {
      ctx.log.info(`Skipping storing the ${label} as it's empty.`)
      return null
    }

    const assetId = await saveBufferAsset(ctx, label, data, {
      contentType,
      fileName,
    })
    if (assetId === null) {
      return null
    }
    return { assetId, contentType, fileName, size: data.byteLength }
  })
}

/**
 * Downloads the page's banner image and stores a downscaled webp version of it.
 * Banners are small, so unlike other downloads they're kept in memory instead
 * of going through a temp file.
 */
const downloadAndStoreBanner = traced('downloadAndStoreBanner', async (ctx: CrawlContext, url: string) => {
  setSpanAttributes({
    'bookmark.url': url,
    'bookmark.domain': getBookmarkDomain(url),
  })
  try {
    const toStore = await crawler.fetchBanner(ctx, url)
    if (!toStore) {
      return null
    }
    // The crawl might have timed out while converting the banner.
    ctx.abortSignal.throwIfAborted()
    const assetId = await saveBufferAsset(ctx, 'banner image', toStore.image, { contentType: toStore.contentType })
    if (assetId === null) {
      return null
    }
    return {
      assetId,
      contentType: toStore.contentType,
      size: toStore.image.byteLength,
    }
  } catch (e) {
    ctx.log.error(`Failed to download and store the banner image: ${formatError(e)}`)
    // A crawler timeout aborts the job-wide signal. Do not turn that abort
    // into a best-effort download miss: the queue runner must observe it so
    // the crawl is retried and is not reported as successfully completed.
    ctx.abortSignal.throwIfAborted()
    return null
  }
})

const downloadAndStoreFile = traced(
  'downloadAndStoreFile',
  async (ctx: CrawlContext, url: string, fileType: 'image' | 'pdf') => {
    const { userId, abortSignal, log } = ctx
    setSpanAttributes({
      'bookmark.url': url,
      'bookmark.domain': getBookmarkDomain(url),
      'asset.type': fileType,
    })
    let assetPath: string | undefined
    try {
      const { body } = await crawler.fetchAsset(ctx, url, fileType)

      const assetId = newAssetId()
      assetPath = path.join(os.tmpdir(), assetId)

      let bytesRead = 0
      const contentLengthEnforcer = new Transform({
        transform(chunk: Uint8Array | Buffer, _, callback) {
          bytesRead += chunk.length

          if (abortSignal.aborted) {
            callback(new Error('AbortError'))
          } else if (bytesRead > serverConfig.maxAssetSizeMb * 1024 * 1024) {
            callback(new Error(`Content length exceeds maximum allowed size: ${serverConfig.maxAssetSizeMb}MB`))
          } else {
            callback(null, chunk) // pass data along unchanged
          }
        },
        flush(callback) {
          callback()
        },
      })

      await pipeline(body, contentLengthEnforcer, fsSync.createWriteStream(assetPath))

      // Like the upload route, trust the bytes rather than the server's
      // Content-Type: the asset gets parsed and rendered as the type it's
      // stored with.
      const contentType = (await fileTypeFromFile(assetPath))?.mime
      const isExpectedType =
        fileType === 'pdf'
          ? contentType === ASSET_TYPES.APPLICATION_PDF
          : contentType !== undefined && IMAGE_ASSET_TYPES.has(contentType)
      if (contentType === undefined || contentType.length === 0 || !isExpectedType) {
        log.warn(`The downloaded ${fileType} is actually ${contentType ?? 'of an unknown type'}, not storing it`)
        return null
      }

      // Check storage quota before saving the asset
      const { data: quotaApproved, error: quotaError } = await tryCatch(
        QuotaService.checkStorageQuota(db, userId, bytesRead),
      )

      if (quotaError) {
        log.warn(`Skipping ${fileType} storage due to quota exceeded: ${quotaError.message}`)
        return null
      }

      await saveAssetFromFile({
        userId,
        assetId,
        metadata: { contentType },
        assetPath,
        quotaApproved,
      })

      log.info(`Downloaded ${fileType} as assetId: ${assetId} (${bytesRead} bytes)`)

      return { assetId, userId, contentType, size: bytesRead }
    } catch (e) {
      log.error(`Failed to download and store ${fileType}: ${formatError(e)}`)
      // A crawler timeout aborts the job-wide signal. Do not turn that abort
      // into a best-effort download miss: the queue runner must observe it so
      // the crawl is retried and is not reported as successfully completed.
      abortSignal.throwIfAborted()
      return null
    } finally {
      if (assetPath !== undefined) {
        await tryCatch(fs.unlink(assetPath))
      }
    }
  },
)

const archiveWebpage = traced('archiveWebpage', async (ctx: CrawlContext, html: string, url: string) => {
  const { userId, abortSignal, log } = ctx
  log.info(`Will attempt to archive page ...`)

  {
    // Archival is a heavy operation, so we need to check if the user is within reasonable quota before proceeding
    const { error: quotaError } = await tryCatch(QuotaService.checkStorageQuota(db, userId, /* estimated size */ 1024))
    if (quotaError) {
      log.warn(`Skipping archival as the user has exceeded their quota: ${quotaError.message}`)
      return null
    }
  }

  const assetId = newAssetId()
  const assetPath = path.join(os.tmpdir(), assetId)

  const res = await crawler.archivePage(ctx, html, url, assetPath)

  if (res.failed) {
    await tryCatch(fs.unlink(assetPath))
    // A job timeout must still fail the job so the crawl is retried rather
    // than reported as completed (see downloadAndStoreFile).
    abortSignal.throwIfAborted()
    log.error(`Failed to archive the page: ${res.shortMessage}`)
    return null
  }

  const contentType = 'text/html'

  // Get file size and check quota before saving
  const stats = await fs.stat(assetPath)
  const fileSize = stats.size

  // Discard oversized archives: media-rich pages can produce 1GB+
  // monolith files that never render and only hang/crash browsers.
  // 0 (default) disables the limit.
  const maxArchiveSizeMb = serverConfig.crawler.fullPageArchiveMaxSizeMb
  if (maxArchiveSizeMb > 0 && fileSize > maxArchiveSizeMb * 1024 * 1024) {
    log.warn(
      `Discarding page archive of ${fileSize} bytes as it exceeds CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB=${maxArchiveSizeMb}.`,
    )
    await tryCatch(fs.unlink(assetPath))
    return null
  }

  const { data: quotaApproved, error: quotaError } = await tryCatch(
    QuotaService.checkStorageQuota(db, userId, fileSize),
  )

  if (quotaError) {
    log.warn(`Skipping page archive storage due to quota exceeded: ${quotaError.message}`)
    await tryCatch(fs.unlink(assetPath))
    return null
  }

  await saveAssetFromFile({
    userId,
    assetId,
    assetPath,
    metadata: {
      contentType,
    },
    quotaApproved,
  })

  log.info(`Done archiving the page as assetId: ${assetId}`)

  return {
    assetId,
    contentType,
    size: await getAssetSize({ userId, assetId }),
  }
})

type StoreHtmlResult =
  | { result: 'stored'; assetId: string; size: number }
  | { result: 'store_inline' }
  | { result: 'not_stored' }

const storeHtmlContent = traced(
  'storeHtmlContent',
  async (ctx: CrawlContext, htmlContent: string | undefined): Promise<StoreHtmlResult> => {
    const { log } = ctx
    setSpanAttributes({
      'bookmark.content.size': htmlContent !== undefined ? Buffer.byteLength(htmlContent, 'utf8') : 0,
    })
    if (htmlContent === undefined || htmlContent.length === 0) {
      return { result: 'not_stored' }
    }

    const contentSize = Buffer.byteLength(htmlContent, 'utf8')

    // Only store in assets if content is >= 50KB
    if (contentSize < serverConfig.crawler.htmlContentSizeThreshold) {
      log.info(`HTML content size (${contentSize} bytes) is below threshold, storing inline`)
      return { result: 'store_inline' }
    }

    const assetId = await saveBufferAsset(ctx, 'HTML content', Buffer.from(htmlContent, 'utf8'), {
      contentType: ASSET_TYPES.TEXT_HTML,
      fileName: null,
    })
    if (assetId === null) {
      return { result: 'not_stored' }
    }
    return { result: 'stored', assetId, size: contentSize }
  },
)

/**
 * Archives the full page with monolith and stores it as the bookmark's
 * full-page archive, replacing (and deleting) the previous one.
 */
async function storeFullPageArchive(
  ctx: CrawlContext,
  htmlContent: string,
  url: string,
  oldAssetId: string | undefined,
): Promise<void> {
  const { bookmarkId, userId } = ctx
  const archiveResult = await archiveWebpage(ctx, htmlContent, url)
  if (!archiveResult) {
    return
  }
  const { assetId, size, contentType } = archiveResult
  db.transaction(txn => {
    updateAsset(
      oldAssetId,
      {
        id: assetId,
        bookmarkId,
        userId,
        assetType: AssetTypes.LINK_FULL_PAGE_ARCHIVE,
        contentType,
        size,
        fileName: null,
      },
      txn,
    )
  })
  if (oldAssetId !== undefined && oldAssetId.length > 0) {
    await silentDeleteAsset(userId, oldAssetId)
  }
}

// ---------------------------------------------------------------------------
// 1. Before crawling
// ---------------------------------------------------------------------------

/**
 * Checks if the domain should be rate limited and throws QueueRetryAfterError if needed.
 * @throws {QueueRetryAfterError} if the domain is rate limited
 */
async function checkDomainRateLimit(ctx: CrawlContext): Promise<void> {
  const { url, log } = ctx
  const crawlerDomainRateLimitConfig = serverConfig.crawler.domainRatelimiting
  if (!crawlerDomainRateLimitConfig) {
    return
  }

  const rateLimitClient = await getRateLimitClient()
  if (!rateLimitClient) {
    return
  }

  const hostname = new URL(url).hostname
  const rateLimitResult = await rateLimitClient.checkRateLimit(
    {
      name: 'domain-ratelimit',
      maxRequests: crawlerDomainRateLimitConfig.maxRequests,
      windowMs: crawlerDomainRateLimitConfig.windowMs,
    },
    hostname,
  )

  if (!rateLimitResult.allowed) {
    const resetInSeconds = rateLimitResult.resetInSeconds
    // Add jitter to prevent thundering herd: +40% random variation
    const jitterFactor = 1.0 + Math.random() * 0.4 // Random value between 1.0 and 1.4
    const delayMs = Math.floor(resetInSeconds * 1000 * jitterFactor)
    log.info(
      `Domain "${hostname}" is rate limited. Will retry in ${(delayMs / 1000).toFixed(2)} seconds (with jitter).`,
    )
    throw new QueueRetryAfterError(`Domain "${hostname}" is rate limited`, delayMs)
  }
}

/**
 * Writes pre-crawl probe metadata strictly fill-only so detached probe writes
 * cannot clobber final metadata stored by a newer retry attempt
 */
async function writeProbeMetadata(ctx: CrawlContext, metadata: ParseSubprocessOutput['metadata']) {
  const { bookmarkId, log } = ctx
  const title = nonEmptyString(metadata.title)
  const description = nonEmptyString(metadata.description)
  const logo = nonEmptyString(metadata.logo)
  // Don't store data URIs as they're not valid URLs and are usually quite large
  const rawImage = nonEmptyString(metadata.image)
  const image = rawImage !== null && !rawImage.startsWith('data:') ? rawImage : null
  if (title === null && description === null && image === null && logo === null) {
    return
  }
  await db
    .update(bookmarkLinks)
    .set({
      ...(title !== null
        ? {
            title: sql`COALESCE(NULLIF(${bookmarkLinks.title}, ''), ${title})`,
          }
        : {}),
      ...(description !== null
        ? {
            description: sql`COALESCE(NULLIF(${bookmarkLinks.description}, ''), ${description})`,
          }
        : {}),
      ...(image !== null
        ? {
            imageUrl: sql`COALESCE(NULLIF(${bookmarkLinks.imageUrl}, ''), ${image})`,
          }
        : {}),
      ...(logo !== null
        ? {
            favicon: sql`COALESCE(NULLIF(${bookmarkLinks.favicon}, ''), ${logo})`,
          }
        : {}),
      // Also record that the probe metadata has been fetched and stored, so
      // crawl retries can skip re-fetching it (see loadStoredProbeMetadata).
      probeMetadataAt: new Date(),
    })
    .where(eq(bookmarkLinks.id, bookmarkId))
  log.info(`Wrote early metadata from the content-type probe.`)
}

/**
 * Reloads previously stored probe metadata from the bookmark row. Used on
 * crawl retries (where `probeMetadataAt` shows a probe already succeeded)
 * instead of re-fetching and re-parsing the page, so the blocked-render merge
 * protection keeps working without the extra fetch. Never rejects.
 */
async function loadStoredProbeMetadata(ctx: CrawlContext): Promise<ParseSubprocessOutput['metadata'] | null> {
  const { bookmarkId, log } = ctx
  const { data: row, error } = await tryCatch(
    db.query.bookmarkLinks.findFirst({
      where: eq(bookmarkLinks.id, bookmarkId),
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
    }),
  )
  if (error || !row) {
    if (error) {
      log.warn(`Failed to load stored probe metadata: ${error}`)
    }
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

// ---------------------------------------------------------------------------
// 2a. The URL is a file (pdf/image)
// ---------------------------------------------------------------------------

/**
 * Downloads the asset from the URL and transforms the linkBookmark to an assetBookmark
 * @param url the url the user provided
 * @param assetType the type of the asset we're downloading
 * @param userId the id of the user
 * @param jobId the id of the job for logging
 * @param bookmarkId the id of the bookmark
 */
const handleAsAssetBookmark = traced('handleAsAssetBookmark', async (ctx: CrawlContext, assetType: 'image' | 'pdf') => {
  const { url, userId, jobId, bookmarkId } = ctx
  setSpanAttributes({ 'asset.type': assetType })
  const downloaded = await downloadAndStoreFile(ctx, url, assetType)
  if (!downloaded) {
    // Unlike screenshots and banner images, this download is the crawl's
    // primary result. Without it the bookmark cannot be converted to an
    // asset and none of the preprocessing/inference jobs can run.
    throw new Error(`[Crawler][${jobId}] Failed to download required ${assetType} asset`)
  }
  const fileName = path.basename(new URL(url).pathname)
  db.transaction(trx => {
    updateAsset(
      undefined,
      {
        id: downloaded.assetId,
        bookmarkId,
        userId,
        assetType: AssetTypes.BOOKMARK_ASSET,
        contentType: downloaded.contentType,
        size: downloaded.size,
        fileName,
      },
      trx,
    )
    trx
      .insert(bookmarkAssets)
      .values({
        id: bookmarkId,
        assetType,
        assetId: downloaded.assetId,
        content: null,
        fileName,
        sourceUrl: url,
      })
      .run()
    // Switch the type of the bookmark from LINK to ASSET
    trx.update(bookmarks).set({ type: BookmarkTypes.ASSET }).where(eq(bookmarks.id, bookmarkId)).run()
    trx.delete(bookmarkLinks).where(eq(bookmarkLinks.id, bookmarkId)).run()
  })
  await AssetPreprocessingQueue.enqueue(
    {
      bookmarkId,
      fixMode: false,
    },
    {
      groupId: userId,
    },
  )
})

// ---------------------------------------------------------------------------
// 2b. The URL is a webpage
// ---------------------------------------------------------------------------

type DBAssetType = typeof assets.$inferInsert
type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

interface OldCrawlAssets {
  screenshotAssetId: string | undefined
  pdfAssetId: string | undefined
  imageAssetId: string | undefined
  contentAssetId: string | undefined
}

interface CrawlAndParseUrlArgs {
  /** Asset ids from a previous crawl of this bookmark, replaced (and deleted) on success. */
  oldAssets: OldCrawlAssets
  precrawledArchiveAssetId: string | undefined
  previouslyCrawled: boolean
  forceStorePdf: boolean
  numRetriesLeft: number
  probeMetadataPromise: Promise<ParseSubprocessOutput['metadata'] | null>
}

interface RenderBlockEvaluation {
  renderBlocked: boolean
  discardBlockedContent: boolean
  renderRedirectedToRoot: boolean
}

async function loadPrecrawledHtml(
  ctx: CrawlContext,
  precrawledArchiveAssetId: string | undefined,
): Promise<string | undefined> {
  if (precrawledArchiveAssetId === undefined || precrawledArchiveAssetId.length === 0) {
    return undefined
  }
  ctx.log.info(`The page has been precrawled. Will use the precrawled archive instead.`)
  const asset = await readAsset({
    userId: ctx.userId,
    assetId: precrawledArchiveAssetId,
  })
  return asset.asset.toString()
}

function parseOptionalDate(date: string | null | undefined): Date | null {
  if (date === undefined || date === null || date.length === 0) {
    return null
  }
  const parsed = new Date(date)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function assessRenderBlockState(
  ctx: CrawlContext,
  params: {
    htmlContent: string
    statusCode: number | null
    renderTitle: string | null | undefined
    contentProvidedByAdapter: boolean | undefined
    probeMetadata: ParseSubprocessOutput['metadata'] | null
    browserUrl: string
  },
): RenderBlockEvaluation {
  const { htmlContent, statusCode, renderTitle, contentProvidedByAdapter, probeMetadata, browserUrl } = params
  // Discard browser captures on blocked status codes or challenge pages; keep adapter content when supplied
  const adapterProvidedContent = contentProvidedByAdapter === true
  const renderIsChallengePage =
    isLikelyChallengePage({
      title: renderTitle,
      htmlContent,
    }) ||
    isLikelyChallengePage({
      title: extractHtmlTitle(htmlContent),
    })
  const renderBlocked = shouldRetryCrawlStatusCode(statusCode) || renderIsChallengePage
  const discardBlockedContent = renderBlocked && !adapterProvidedContent
  const renderRedirectedToRoot = isDeepPathRedirectedToRoot(ctx.url, browserUrl)
  addLogFields<'crawlerWorker.run'>({
    'crawler.render_blocked': renderBlocked,
  })
  if (renderBlocked && adapterProvidedContent) {
    ctx.log.info(
      `The rendered page looks blocked (status ${statusCode}), but a site adapter provided content; keeping adapter content and discarding blocked browser captures.`,
    )
  } else if (discardBlockedContent && probeMetadata) {
    ctx.log.info(
      `The rendered page looks blocked (status ${statusCode}); using preflight probe metadata and discarding blocked render content.`,
    )
  } else if (discardBlockedContent) {
    ctx.log.info(
      `The rendered page looks blocked (status ${statusCode}) with no clean probe metadata; discarding blocked render metadata and content.`,
    )
  } else if (renderRedirectedToRoot && probeMetadata) {
    ctx.log.info(`The rendered page redirected to the site root; preferring preflight probe metadata.`)
  }
  return { renderBlocked, discardBlockedContent, renderRedirectedToRoot }
}

function buildBlockedMetadataUpdate(params: {
  meta: ReturnType<typeof resolveMetadata>
  statusCode: number | null
  imageUrl: string | null
  datePublished: Date | null
  dateModified: Date | null
}) {
  const { meta, statusCode, imageUrl, datePublished, dateModified } = params
  const fields: Record<string, unknown> = { crawlStatusCode: statusCode }
  const entries: [string, unknown][] = [
    ['title', nonEmptyString(meta.title)],
    ['description', nonEmptyString(meta.description)],
    ['imageUrl', nonEmptyString(imageUrl)],
    ['favicon', nonEmptyString(meta.logo)],
    ['author', nonEmptyString(meta.author)],
    ['publisher', nonEmptyString(meta.publisher)],
    ['datePublished', datePublished],
    ['dateModified', dateModified],
  ]
  for (const [key, value] of entries) {
    if (value !== null) {
      fields[key] = value
    }
  }
  return fields
}

async function persistLinkMetadata(
  bookmarkId: string,
  params: {
    meta: ReturnType<typeof resolveMetadata>
    statusCode: number | null
    renderBlocked: boolean
  },
): Promise<void> {
  const { meta, statusCode, renderBlocked } = params
  const imageUrl =
    meta.image !== null && meta.image !== undefined && meta.image.startsWith('data:') ? null : (meta.image ?? null)
  const datePublished = parseOptionalDate(meta.datePublished)
  const dateModified = parseOptionalDate(meta.dateModified)

  // Write metadata before slow asset downloads; fill-only when blocked so imported/existing values stay intact
  const payload = renderBlocked
    ? buildBlockedMetadataUpdate({ meta, statusCode, imageUrl, datePublished, dateModified })
    : {
        title: meta.title,
        description: meta.description,
        // Don't store data URIs as they're not valid URLs and are usually quite large
        imageUrl,
        favicon: meta.logo,
        crawlStatusCode: statusCode,
        author: meta.author,
        publisher: meta.publisher,
        datePublished,
        dateModified,
      }
  await db.update(bookmarkLinks).set(payload).where(eq(bookmarkLinks.id, bookmarkId))
}

function updateLinkContentInTx(
  txn: DbTransaction,
  params: {
    bookmarkId: string
    userId: string
    discardBlockedContent: boolean
    previouslyCrawled: boolean
    inlineHtmlContent: string | null
    htmlContentAssetInfo: StoreHtmlResult
    oldContentAssetId: string | undefined
    finalReaderViewAssessment: ParseSubprocessOutput['readerViewAssessment'] | undefined
    assetIdsToDelete: (string | undefined)[]
  },
): void {
  const {
    bookmarkId,
    userId,
    discardBlockedContent,
    previouslyCrawled,
    inlineHtmlContent,
    htmlContentAssetInfo,
    oldContentAssetId,
    finalReaderViewAssessment,
    assetIdsToDelete,
  } = params

  if (discardBlockedContent) {
    // Keep earlier extracted content on blocked recrawls; record challenge assessment only on first crawl
    txn
      .update(bookmarkLinks)
      .set(
        previouslyCrawled
          ? { crawledAt: new Date() }
          : {
              crawledAt: new Date(),
              htmlContent: null,
              contentAssetId: null,
              readerViewStatus: finalReaderViewAssessment?.status ?? null,
              readerViewScore: finalReaderViewAssessment?.score ?? null,
              readerViewReasons: finalReaderViewAssessment?.reasons ?? null,
              readerViewClassifierVersion: finalReaderViewAssessment?.classifierVersion ?? null,
            },
      )
      .where(eq(bookmarkLinks.id, bookmarkId))
      .run()
    return
  }

  txn
    .update(bookmarkLinks)
    .set({
      crawledAt: new Date(),
      htmlContent: inlineHtmlContent,
      contentAssetId: htmlContentAssetInfo.result === 'stored' ? htmlContentAssetInfo.assetId : null,
      readerViewStatus: finalReaderViewAssessment?.status ?? null,
      readerViewScore: finalReaderViewAssessment?.score ?? null,
      readerViewReasons: finalReaderViewAssessment?.reasons ?? null,
      readerViewClassifierVersion: finalReaderViewAssessment?.classifierVersion ?? null,
    })
    .where(eq(bookmarkLinks.id, bookmarkId))
    .run()

  if (htmlContentAssetInfo.result === 'stored') {
    updateAsset(
      oldContentAssetId,
      {
        id: htmlContentAssetInfo.assetId,
        bookmarkId,
        userId,
        assetType: AssetTypes.LINK_HTML_CONTENT,
        contentType: ASSET_TYPES.TEXT_HTML,
        size: htmlContentAssetInfo.size,
        fileName: null,
      },
      txn,
    )
    assetIdsToDelete.push(oldContentAssetId)
  } else if (oldContentAssetId !== undefined && oldContentAssetId.length > 0) {
    // Unlink the old content asset
    txn.delete(assets).where(eq(assets.id, oldContentAssetId)).run()
    assetIdsToDelete.push(oldContentAssetId)
  }
}

type CapturedAssetInfo = NonNullable<Awaited<ReturnType<typeof storeCapturedAsset>>>

function updateCapturedAssetsInTx(
  txn: DbTransaction,
  params: {
    bookmarkId: string
    userId: string
    renderBlocked: boolean
    oldAssets: OldCrawlAssets
    screenshotAssetInfo: CapturedAssetInfo | null
    pdfAssetInfo: CapturedAssetInfo | null
    imageAssetInfo: DBAssetType | null
    assetIdsToDelete: (string | undefined)[]
  },
): void {
  const {
    bookmarkId,
    userId,
    renderBlocked,
    oldAssets,
    screenshotAssetInfo,
    pdfAssetInfo,
    imageAssetInfo,
    assetIdsToDelete,
  } = params

  if (renderBlocked) {
    // Discard eagerly captured blocked screenshot/pdf assets without replacing good earlier captures
    assetIdsToDelete.push(screenshotAssetInfo?.assetId, pdfAssetInfo?.assetId)
  } else {
    if (screenshotAssetInfo) {
      updateAsset(
        oldAssets.screenshotAssetId,
        {
          id: screenshotAssetInfo.assetId,
          bookmarkId,
          userId,
          assetType: AssetTypes.LINK_SCREENSHOT,
          contentType: screenshotAssetInfo.contentType,
          size: screenshotAssetInfo.size,
          fileName: screenshotAssetInfo.fileName,
        },
        txn,
      )
      assetIdsToDelete.push(oldAssets.screenshotAssetId)
    }
    if (pdfAssetInfo) {
      updateAsset(
        oldAssets.pdfAssetId,
        {
          id: pdfAssetInfo.assetId,
          bookmarkId,
          userId,
          assetType: AssetTypes.LINK_PDF,
          contentType: pdfAssetInfo.contentType,
          size: pdfAssetInfo.size,
          fileName: pdfAssetInfo.fileName,
        },
        txn,
      )
      assetIdsToDelete.push(oldAssets.pdfAssetId)
    }
  }

  if (imageAssetInfo) {
    updateAsset(oldAssets.imageAssetId, imageAssetInfo, txn)
    assetIdsToDelete.push(oldAssets.imageAssetId)
  }
}

/**
 * Crawls the url, parses it, and persists the bookmark's metadata, content,
 * and assets. Returns the rendered page's html and final url, which the
 * full-page archival (run later by the caller) works from.
 */
const crawlAndParseUrl = traced(
  'crawlAndParseUrl',
  async (
    ctx: CrawlContext,
    args: CrawlAndParseUrlArgs,
  ): Promise<{ htmlContent: string; url: string; renderBlocked: boolean }> => {
    const { userId, jobId, bookmarkId, abortSignal, runProxy, log } = ctx
    const {
      oldAssets,
      precrawledArchiveAssetId,
      previouslyCrawled,
      forceStorePdf,
      numRetriesLeft,
      probeMetadataPromise,
    } = args
    const sanitizedProxyUrl = redactUrlCredentials(runProxy.httpsProxy ?? runProxy.httpProxy ?? '')

    setSpanAttributes({
      'crawler.forceStorePdf': forceStorePdf,
      'crawler.hasPrecrawledArchive': precrawledArchiveAssetId !== undefined && precrawledArchiveAssetId.length > 0,
    })
    const precrawledHtml = await loadPrecrawledHtml(ctx, precrawledArchiveAssetId)
    const result = await crawler.fetchPage(ctx, {
      forceStorePdf,
      precrawledHtml,
      skipParseOnRetryableStatus: numRetriesLeft > 0,
    })
    abortSignal.throwIfAborted()

    const { htmlContent, screenshot, pdf, statusCode, url: browserUrl } = result

    // Track status code in Prometheus
    if (statusCode !== null) {
      crawlerStatusCodeCounter.labels(statusCode.toString(), sanitizedProxyUrl).inc()
      setSpanAttributes({
        'crawler.statusCode': statusCode,
      })
    }
    addLogFields<'crawlerWorker.run'>({
      'crawler.status_code': statusCode,
    })

    if (shouldRetryCrawlStatusCode(statusCode)) {
      if (numRetriesLeft > 0) {
        throw new Error(
          `[Crawler][${jobId}] Received status code ${statusCode}. Will retry crawl. Retries left: ${numRetriesLeft}`,
        )
      }
      log.info(`Received status code ${statusCode} on latest retry attempt. Proceeding without retry.`)
    }

    // Assets stored before the commit below are deleted if the crawl fails
    // before it (the commit moves them out of this stack).
    using uncommitted = new DisposableStack()
    const deleteUnlessCommitted = async <T>(stored: Promise<T>, assetIdOf: (stored: T) => string | undefined) => {
      const assetId = stored.then(assetIdOf, () => undefined)
      uncommitted.defer(() => void assetId.then(async id => silentDeleteAsset(userId, id)))
      return stored
    }

    // Store the screenshot and pdf while the page is being parsed.
    const screenshotStored = deleteUnlessCommitted(
      storeCapturedAsset(ctx, 'screenshot', screenshot),
      asset => asset?.assetId,
    )
    const pdfStored = deleteUnlessCommitted(storeCapturedAsset(ctx, 'pdf', pdf), asset => asset?.assetId)

    const parsed = await raceWith(result.parsed, abortRace(abortSignal))
    abortSignal.throwIfAborted()
    // fetchPage only skips the parse for the retryable status codes above.
    if (!parsed) {
      throw new Error(`[Crawler][${jobId}] The page wasn't parsed`)
    }
    const {
      metadata: renderMeta,
      readableContent: parsedReadableContent,
      contentProvidedByAdapter,
      readerViewAssessment,
    } = parsed

    // The probe metadata extraction has been running alongside the crawl;
    // this is the point where it's needed. The promise never rejects and
    // all its underlying work is time-bounded.
    const probeMetadata = await probeMetadataPromise
    abortSignal.throwIfAborted()

    const { renderBlocked, discardBlockedContent, renderRedirectedToRoot } = assessRenderBlockState(ctx, {
      htmlContent,
      statusCode,
      renderTitle: renderMeta.title,
      contentProvidedByAdapter,
      probeMetadata,
      browserUrl,
    })
    const meta = resolveMetadata(renderMeta, probeMetadata, renderBlocked || renderRedirectedToRoot, {
      discardRender: discardBlockedContent,
    })
    const finalReaderViewAssessment = discardBlockedContent
      ? applyChallengePageAssessment(unavailableReaderViewAssessment(), true)
      : readerViewAssessment

    await persistLinkMetadata(bookmarkId, { meta, statusCode, renderBlocked })

    let readableContent = discardBlockedContent ? null : parsedReadableContent
    const bannerSourceImage = nonEmptyString(meta.image)

    const [screenshotAssetInfo, pdfAssetInfo, htmlContentAssetInfo, banner] = await raceWith(
      Promise.all([
        screenshotStored,
        pdfStored,
        discardBlockedContent
          ? Promise.resolve({ result: 'store_inline' as const })
          : deleteUnlessCommitted(storeHtmlContent(ctx, readableContent?.content), html =>
              html.result === 'stored' ? html.assetId : undefined,
            ),
        bannerSourceImage !== null && serverConfig.crawler.downloadBannerImage
          ? deleteUnlessCommitted(downloadAndStoreBanner(ctx, bannerSourceImage), asset => asset?.assetId)
          : null,
      ]),
      abortRace(abortSignal),
    )
    abortSignal.throwIfAborted()
    const imageAssetInfo: DBAssetType | null = banner
      ? {
          id: banner.assetId,
          bookmarkId,
          userId,
          assetType: AssetTypes.LINK_BANNER_IMAGE,
          contentType: banner.contentType,
          size: banner.size,
        }
      : null

    // Phase 2: Write content and asset references.
    // TODO(important): Restrict the size of content to store
    const assetIdsToDelete: (string | undefined)[] = []
    const inlineHtmlContent = htmlContentAssetInfo.result === 'store_inline' ? (readableContent?.content ?? null) : null
    readableContent = null
    db.transaction(txn => {
      updateLinkContentInTx(txn, {
        bookmarkId,
        userId,
        discardBlockedContent,
        previouslyCrawled,
        inlineHtmlContent,
        htmlContentAssetInfo,
        oldContentAssetId: oldAssets.contentAssetId,
        finalReaderViewAssessment,
        assetIdsToDelete,
      })
      updateCapturedAssetsInTx(txn, {
        bookmarkId,
        userId,
        renderBlocked,
        oldAssets,
        screenshotAssetInfo,
        pdfAssetInfo,
        imageAssetInfo,
        assetIdsToDelete,
      })
    })
    // Committed: keep the new assets.
    uncommitted.move()

    // Delete the old assets if any
    await Promise.all(assetIdsToDelete.map(async assetId => silentDeleteAsset(userId, assetId)))

    return {
      htmlContent,
      url: browserUrl,
      renderBlocked,
    }
  },
)

interface StoreOfflineCopiesArgs {
  archiveFullPage: boolean
  storePdf: boolean
  precrawledArchiveAssetId: string | undefined
  /** Replaced (and deleted) when a new copy is stored. */
  oldPdfAssetId: string | undefined
  oldFullPageArchiveAssetId: string | undefined
  numRetriesLeft: number
}

async function saveOfflinePdfAsset(
  ctx: CrawlContext,
  pdf: Buffer | undefined,
  oldPdfAssetId: string | undefined,
): Promise<void> {
  const { bookmarkId, userId, abortSignal } = ctx
  const pdfAssetInfo = await raceWith(storeCapturedAsset(ctx, 'pdf', pdf), abortRace(abortSignal))
  abortSignal.throwIfAborted()
  if (!pdfAssetInfo) {
    return
  }
  db.transaction(txn => {
    updateAsset(
      oldPdfAssetId,
      {
        id: pdfAssetInfo.assetId,
        bookmarkId,
        userId,
        assetType: AssetTypes.LINK_PDF,
        contentType: pdfAssetInfo.contentType,
        size: pdfAssetInfo.size,
        fileName: pdfAssetInfo.fileName,
      },
      txn,
    )
  })
  if (oldPdfAssetId !== undefined && oldPdfAssetId.length > 0) {
    await silentDeleteAsset(userId, oldPdfAssetId)
  }
}

/**
 * Captures only the offline copies the user asked for (a PDF and/or a
 * full-page archive) from a fresh fetch of the page. Unlike a recrawl, the
 * bookmark's metadata, content, screenshot and crawl status are left as they
 * are, and no post-crawl jobs (inference, reindexing, webhooks) are enqueued.
 */
const storeOfflineCopies = traced(
  'storeOfflineCopies',
  async (ctx: CrawlContext, args: StoreOfflineCopiesArgs): Promise<void> => {
    const { jobId, abortSignal, runProxy, log } = ctx
    const storePdf = args.storePdf
    // A precrawled archive is already the bookmark's offline archive, and the
    // regular crawl doesn't archive those bookmarks either.
    const hasPrecrawledArchive = args.precrawledArchiveAssetId !== undefined && args.precrawledArchiveAssetId.length > 0
    const archiveFullPage = args.archiveFullPage && !hasPrecrawledArchive
    if (args.archiveFullPage && !archiveFullPage) {
      log.info(`Skipping the full page archive as the bookmark has a precrawled archive.`)
    }
    if (!storePdf && !archiveFullPage) {
      return
    }

    const page = await crawler.fetchPage(ctx, {
      forceStorePdf: storePdf,
      skipParseOnRetryableStatus: true,
      skipScreenshot: true,
      skipPdf: !storePdf,
      skipParse: true,
    })
    // Nothing to parse, but a response that fails after the page has to
    // fail the job too.
    await raceWith(page.parsed, abortRace(abortSignal))
    abortSignal.throwIfAborted()

    crawlerStatusCodeCounter
      .labels(page.statusCode.toString(), redactUrlCredentials(runProxy.httpsProxy ?? runProxy.httpProxy ?? ''))
      .inc()
    addLogFields<'crawlerWorker.run'>({
      'crawler.status_code': page.statusCode,
    })

    // Unlike a regular crawl, there's nothing worth keeping from a blocked
    // page, and storing it would replace a good copy from an earlier capture.
    const pageTitle = extractHtmlTitle(page.htmlContent)
    if (!shouldRetryCrawlStatusCode(page.statusCode) && isHumanOnlyInterstitial(pageTitle, page.htmlContent)) {
      // Consent walls and human-solved verification interstitials are
      // deterministic for a given egress IP/region, so retrying won't clear
      // them. Leave any existing offline copies untouched without burning retries.
      log.warn(
        `The page returned a human-only interstitial ("${pageTitle}"); skipping offline copy capture without retrying.`,
      )
      return
    }
    if (
      shouldRetryCrawlStatusCode(page.statusCode) ||
      isLikelyChallengePage({
        // The page isn't parsed, so read the title straight from the html.
        title: pageTitle,
        htmlContent: page.htmlContent,
      })
    ) {
      throw new Error(
        `[Crawler][${jobId}] The page looks blocked (status code ${page.statusCode}). Not storing offline copies.${args.numRetriesLeft > 0 ? ` Will retry. Retries left: ${args.numRetriesLeft}` : ''}`,
      )
    }

    if (storePdf) {
      await saveOfflinePdfAsset(ctx, page.pdf, args.oldPdfAssetId)
    }

    if (archiveFullPage) {
      await storeFullPageArchive(ctx, page.htmlContent, page.url, args.oldFullPageArchiveAssetId)
    }
  },
)

// ---------------------------------------------------------------------------
// 3. After crawling
// ---------------------------------------------------------------------------

/**
 * Enqueues the follow-up work after a successful webpage crawl: inference
 * (tagging/summarization/embeddings), search reindexing, video download, and
 * the "crawled" webhook.
 */
async function enqueuePostCrawlJobs(ctx: CrawlContext, job: DequeuedJob<ZCrawlLinkRequest>): Promise<void> {
  const { bookmarkId, userId, url } = ctx
  // Propagate priority to child jobs
  const enqueueOpts: EnqueueOptions = {
    priority: job.priority,
    groupId: userId,
  }

  // Enqueue openai job (if not set, assume it's true for backward compatibility)
  if (job.data.runInference !== false) {
    if (serverConfig.embedding.enableAutoIndexing) {
      await EmbeddingsQueue.enqueue(
        {
          bookmarkId,
          type: 'embed',
          runTaggingOnComplete: true,
        },
        enqueueOpts,
      )
    } else {
      await OpenAIQueue.enqueue(
        {
          bookmarkId,
          type: 'tag',
        },
        enqueueOpts,
      )
    }
    await OpenAIQueue.enqueue(
      {
        bookmarkId,
        type: 'summarize',
      },
      enqueueOpts,
    )
  }

  // Update the search index
  await triggerSearchReindex(bookmarkId, enqueueOpts)

  if (serverConfig.crawler.downloadVideo) {
    // Trigger a potential download of a video from the URL
    await VideoWorkerQueue.enqueue(
      {
        bookmarkId,
        url,
      },
      enqueueOpts,
    )
  }

  // Trigger a webhook
  {
    const webhookService = new WebhooksService(db)
    await webhookService.triggerWebhook(bookmarkId, 'crawled', userId, enqueueOpts)
  }
}

// ---------------------------------------------------------------------------
// Worker runner & queue entrypoint
// ---------------------------------------------------------------------------

interface CrawlerRunResult {
  status: 'completed'
}

async function resolveProbeMetadataForCrawl(
  ctx: CrawlContext,
  reuseStoredProbeMetadata: boolean,
  probeMetadata: UrlProbeResult['metadata'],
): Promise<ParseSubprocessOutput['metadata'] | null> {
  // Overlap early probe write with the crawl; fill-only guards against out-of-order retry writes
  if (reuseStoredProbeMetadata) {
    return loadStoredProbeMetadata(ctx)
  }
  const metadata = await probeMetadata
  if (metadata) {
    const { error } = await tryCatch(writeProbeMetadata(ctx, metadata))
    if (error) {
      ctx.log.warn(`Failed to write early probe metadata: ${error}`)
    }
  }
  return metadata
}

async function runCrawlBranch(
  ctx: CrawlContext,
  params: {
    job: DequeuedJob<ZCrawlLinkRequest>
    contentType: string | null
    probeMetadata: UrlProbeResult['metadata']
    reuseStoredProbeMetadata: boolean
    hasPrecrawledArchive: boolean
    precrawledArchiveAssetId: string | undefined
    oldAssets: OldCrawlAssets
    oldFullPageArchiveAssetId: string | undefined
    crawledAt: Date | null
    archiveFullPage: boolean | undefined
    storePdf: boolean | undefined
    numRetriesLeft: number
  },
): Promise<void> {
  const {
    job,
    contentType,
    probeMetadata,
    reuseStoredProbeMetadata,
    hasPrecrawledArchive,
    precrawledArchiveAssetId,
    oldAssets,
    oldFullPageArchiveAssetId,
    crawledAt,
    archiveFullPage,
    storePdf,
    numRetriesLeft,
  } = params

  if (contentType === ASSET_TYPES.APPLICATION_PDF) {
    await handleAsAssetBookmark(ctx, 'pdf')
    return
  }
  if (contentType !== null && IMAGE_ASSET_TYPES.has(contentType) && SUPPORTED_UPLOAD_ASSET_TYPES.has(contentType)) {
    await handleAsAssetBookmark(ctx, 'image')
    return
  }

  const probeMetadataPromise = resolveProbeMetadataForCrawl(ctx, reuseStoredProbeMetadata, probeMetadata)
  const page = await crawlAndParseUrl(ctx, {
    oldAssets,
    precrawledArchiveAssetId,
    previouslyCrawled: crawledAt !== null,
    forceStorePdf: storePdf ?? false,
    numRetriesLeft,
    probeMetadataPromise,
  })

  await enqueuePostCrawlJobs(ctx, job)

  // Archive last since it fails most often; skip blocked pages to preserve valid earlier archives
  if (
    !hasPrecrawledArchive &&
    !page.renderBlocked &&
    (serverConfig.crawler.fullPageArchive || archiveFullPage === true)
  ) {
    await storeFullPageArchive(ctx, page.htmlContent, page.url, oldFullPageArchiveAssetId)
  }
}

async function runCrawler(job: DequeuedJob<ZCrawlLinkRequest>, maxRetries: number): Promise<CrawlerRunResult> {
  const jobId = `${job.id}:${job.runNumber}`
  const log = crawlLogger(jobId)
  const numRetriesLeft = Math.max(maxRetries - job.runNumber, 0)

  const request = zCrawlLinkRequestSchema.safeParse(job.data)
  if (!request.success) {
    log.error(`Got malformed job request: ${request.error.toString()}`)
    return { status: 'completed' }
  }

  const { bookmarkId, archiveFullPage, storePdf, offlineCopiesOnly } = request.data
  // Add the bookmark id before any database or network work so failed and
  // aborted crawler events remain discoverable by bookmark id.
  addLogFields<'crawlerWorker.run'>({
    'bookmark.id': bookmarkId,
  })
  const {
    url,
    userId,
    createdAt,
    crawledAt,
    screenshotAssetId: oldScreenshotAssetId,
    pdfAssetId: oldPdfAssetId,
    imageAssetId: oldImageAssetId,
    fullPageArchiveAssetId: oldFullPageArchiveAssetId,
    contentAssetId: oldContentAssetId,
    precrawledArchiveAssetId,
    probeMetadataAt,
  } = await getBookmarkDetails(bookmarkId)

  const userData = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { browserCrawlingEnabled: true },
  })
  if (!userData) {
    log.error(`User ${userId} not found`)
    throw new Error(`User ${userId} not found`)
  }

  const runProxy = selectRunProxies()
  const ctx: CrawlContext = {
    jobId,
    bookmarkId,
    userId,
    url,
    abortSignal: job.abortSignal,
    runProxy,
    // null means the user has no explicit setting, which defaults to enabled.
    browserCrawlingEnabled: userData.browserCrawlingEnabled !== false,
    log,
  }

  addLogFields<'crawlerWorker.run'>({
    'user.id': userId,
    'crawler.url': url,
    'crawler.domain': getBookmarkDomain(url),
    'crawler.proxy': redactUrlCredentials(runProxy.httpsProxy ?? runProxy.httpProxy ?? ''),
  })
  setSpanAttributes({
    'crawler.archiveFullPage': archiveFullPage,
    'crawler.offlineCopiesOnly': offlineCopiesOnly,
    'bookmark.id': bookmarkId,
    'bookmark.url': url,
    'bookmark.domain': getBookmarkDomain(url),
    'user.id': userId,
    'crawler.proxy': redactUrlCredentials(runProxy.httpsProxy ?? runProxy.httpProxy ?? ''),
  })

  log.info(`Will crawl "${truncateUrl(url)}" for link with id "${bookmarkId}"`)
  await checkDomainRateLimit(ctx)

  if (offlineCopiesOnly) {
    await storeOfflineCopies(ctx, {
      archiveFullPage,
      storePdf,
      precrawledArchiveAssetId,
      oldPdfAssetId,
      oldFullPageArchiveAssetId,
      numRetriesLeft,
    })
    return { status: 'completed' }
  }

  const hasPrecrawledArchive = precrawledArchiveAssetId !== undefined && precrawledArchiveAssetId.length > 0
  if (hasPrecrawledArchive) {
    log.info(`Skipped fetching content-type for the url ${url} as precrawledArchiveAssetId exists`)
  }
  // Reuse stored probe metadata on retries instead of re-fetching
  const reuseStoredProbeMetadata = job.runNumber > 0 && probeMetadataAt !== null
  const { contentType, metadata: probeMetadata }: UrlProbeResult = hasPrecrawledArchive
    ? { contentType: ASSET_TYPES.TEXT_HTML, metadata: Promise.resolve(null) }
    : await crawler.getContentTypeAndMetadata(ctx, {
        skipMetadataExtraction: reuseStoredProbeMetadata,
      })
  job.abortSignal.throwIfAborted()

  await runCrawlBranch(ctx, {
    job,
    contentType,
    probeMetadata,
    reuseStoredProbeMetadata,
    hasPrecrawledArchive,
    precrawledArchiveAssetId,
    oldAssets: {
      screenshotAssetId: oldScreenshotAssetId,
      pdfAssetId: oldPdfAssetId,
      imageAssetId: oldImageAssetId,
      contentAssetId: oldContentAssetId,
    },
    oldFullPageArchiveAssetId,
    crawledAt,
    archiveFullPage,
    storePdf,
    numRetriesLeft,
  })

  // Record the latency from bookmark creation to crawl completion.
  // Only for first-time, high-priority crawls (excludes recrawls and imports).
  if (crawledAt === null && job.priority === 0) {
    const latencySeconds = (Date.now() - createdAt.getTime()) / 1000
    bookmarkCrawlLatencyHistogram.observe(latencySeconds)
  }

  return { status: 'completed' }
}

export class CrawlerWorker {
  /**
   * Boots the browser/adblocker/cookies without the queue runner. Used by the
   * adhoc crawl CLI (scripts/crawlAdhoc.ts).
   */
  static async prepareForAdhoc(): Promise<void> {
    await localCrawler.init()

    // Refuse silent browserless fallback so adhoc runs always fail loudly when Chrome is unreachable
    const hasBrowserBackend =
      (serverConfig.crawler.browserWebUrl?.length ?? 0) > 0 ||
      (serverConfig.crawler.browserWebSocketUrl?.length ?? 0) > 0
    if (!hasBrowserBackend) {
      throw new Error(
        '[adhoc] No browser backend configured: refusing to run. crawlPage() ' +
          'would silently fall back to a plain HTTP fetch. Set BROWSER_WEB_URL ' +
          'or BROWSER_WEBSOCKET_URL to a reachable Chrome.',
      )
    }
    if (!serverConfig.crawler.browserConnectOnDemand && !getGlobalBrowser()) {
      throw new Error(
        '[adhoc] Browser failed to connect: refusing to run. crawlPage() would ' +
          'silently fall back to a plain HTTP fetch. Check that BROWSER_WEB_URL / ' +
          'BROWSER_WEBSOCKET_URL points at a reachable Chrome.',
      )
    }
  }

  static async build(queue: Queue<ZCrawlLinkRequest>) {
    await crawler.init()

    logger.info('Starting crawler worker ...')
    const worker = (await getQueueClient()).createRunner<ZCrawlLinkRequest, CrawlerRunResult>(
      queue,
      {
        run: withWorkerTracing(
          'crawlerWorker.run',
          withWorkerEventLog('crawlerWorker.run', async job => runCrawler(job, queue.opts.defaultJobArgs.numRetries)),
        ),
        onComplete: async (job: DequeuedJob<ZCrawlLinkRequest>) => {
          workerStatsCounter.labels('crawler', 'completed').inc()
          const jobId = job.id
          logger.info(`[Crawler][${jobId}] Completed successfully`)
          const bookmarkId = job.data.bookmarkId
          // Offline copy captures don't touch the bookmark's crawl state.
          if (bookmarkId !== undefined && bookmarkId.length > 0 && job.data.offlineCopiesOnly !== true) {
            await db
              .update(bookmarkLinks)
              .set({
                crawlStatus: 'success',
              })
              .where(eq(bookmarkLinks.id, bookmarkId))
          }
        },
        onError: async (job: DequeuedJobError<ZCrawlLinkRequest>) => {
          workerStatsCounter.labels('crawler', 'failed').inc()
          if (job.numRetriesLeft === 0) {
            workerStatsCounter.labels('crawler', 'failed_permanent').inc()
          }
          const jobId = job.id
          logger.error(`[Crawler][${jobId}] Crawling job failed: ${job.error}\n${job.error.stack}`)
          const bookmarkId = job.data?.bookmarkId
          if (
            bookmarkId !== undefined &&
            bookmarkId.length > 0 &&
            job.numRetriesLeft === 0 &&
            job.data?.offlineCopiesOnly !== true
          ) {
            db.transaction(tx => {
              tx.update(bookmarkLinks)
                .set({
                  crawlStatus: 'failure',
                })
                .where(eq(bookmarkLinks.id, bookmarkId))
                .run()
              tx.update(bookmarks)
                .set({
                  taggingStatus: null,
                })
                .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.taggingStatus, 'pending')))
                .run()
              tx.update(bookmarks)
                .set({
                  summarizationStatus: null,
                })
                .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.summarizationStatus, 'pending')))
                .run()
              tx.update(bookmarks)
                .set({
                  embeddingStatus: null,
                })
                .where(and(eq(bookmarks.id, bookmarkId), eq(bookmarks.embeddingStatus, 'pending')))
                .run()
            })
          }
        },
      },
      {
        pollIntervalMs: 1000,
        timeoutSecs: serverConfig.crawler.jobTimeoutSec,
        concurrency: serverConfig.crawler.numWorkers,
      },
    )

    return worker
  }
}
