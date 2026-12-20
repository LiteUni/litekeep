import type { ParseHtmlOutput } from './html/parse-html'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { ASSET_TYPES } from '@liteuni/litekeep-core'
import { getServerConfig, isBrowserConfigured } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { readBodyWithLimit, safeFetch, validateUrl } from '../network'
import { withBrowserPage } from './browser'
import { normalizeContentType, shouldRetryCrawlStatusCode, truncateUrl } from './crawler-utils'
import { decodeHtml } from './decode-html'
import { isLikelyChallengePage } from './html/interstitials'
import { parseHtml } from './html/parse-html'

const probeMaxBodyBytes = 2 * 1024 * 1024
const probeTimeoutMs = 30_000
const htmlContentTypes = new Set<string>([ASSET_TYPES.TEXT_HTML, 'application/xhtml+xml'])

export interface CrawlContext {
  env: LitekeepEnv
  jobId: string
  bookmarkId: string
  userId: string
  url: string
  abortSignal: AbortSignal
  browserCrawlingEnabled: boolean
  log: Record<'info' | 'warn' | 'error', (message: string) => void>
}

export interface UrlProbeResult {
  contentType: string | null
  metadata: ParseHtmlOutput['metadata'] | null
}

export interface CrawlPageResult {
  htmlContent: string
  screenshot: Uint8Array | undefined
  pdf: Uint8Array | undefined
  statusCode: number
  url: string
  parsed: ParseHtmlOutput | null
}

export interface FetchPageOptions {
  forceStorePdf: boolean
  precrawledHtml?: string
  skipParseOnRetryableStatus: boolean
  skipScreenshot?: boolean
  skipPdf?: boolean
  skipParse?: boolean
}

export function createCrawlLogger(jobId: string) {
  const prefix = `[Crawler][${jobId}]`
  return {
    info: (message: string) => logger.info(`${prefix} ${message}`),
    warn: (message: string) => logger.warn(`${prefix} ${message}`),
    error: (message: string) => logger.error(`${prefix} ${message}`),
  }
}

export async function probeUrlContentTypeAndMetadata(
  ctx: CrawlContext,
  opts?: { skipMetadataExtraction?: boolean },
): Promise<UrlProbeResult> {
  const config = getServerConfig(ctx.env)
  let response: Response
  try {
    ctx.log.info(`Probing content-type for ${truncateUrl(ctx.url)}`)
    response = await safeFetch(ctx.url, {
      env: ctx.env,
      method: 'GET',
      signal: AbortSignal.any([AbortSignal.timeout(probeTimeoutMs), ctx.abortSignal]),
      headers:
        config.crawler.preflightUserAgent !== undefined && config.crawler.preflightUserAgent.length > 0
          ? { 'User-Agent': config.crawler.preflightUserAgent }
          : undefined,
    })
  } catch (error) {
    ctx.log.error(
      `Failed to probe content-type for ${truncateUrl(ctx.url)}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return { contentType: null, metadata: null }
  }

  const rawContentType = response.headers.get('content-type')
  const contentType = normalizeContentType(rawContentType)
  if (contentType === null || !htmlContentTypes.has(contentType)) {
    await response.body?.cancel().catch(() => undefined)
    return { contentType, metadata: null }
  }

  if (opts?.skipMetadataExtraction || shouldRetryCrawlStatusCode(response.status)) {
    await response.body?.cancel().catch(() => undefined)
    return { contentType, metadata: null }
  }

  try {
    const body = await readBodyWithLimit(response, probeMaxBodyBytes)
    const htmlContent = decodeHtml(body, rawContentType)
    const parsed = await parseHtml(htmlContent, response.url || ctx.url, ctx.jobId, { metadataOnly: true })
    if (isLikelyChallengePage({ title: parsed.metadata.title, htmlContent })) {
      return { contentType, metadata: null }
    }
    return { contentType, metadata: parsed.metadata }
  } catch (error) {
    ctx.log.warn(
      `Failed to extract probe metadata for ${truncateUrl(ctx.url)}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return { contentType, metadata: null }
  }
}

async function fetchPageOverHttp(ctx: CrawlContext): Promise<Omit<CrawlPageResult, 'parsed'>> {
  const maxBytes = getServerConfig(ctx.env).maxAssetSizeMb * 1024 * 1024
  ctx.log.info(`Fetching ${truncateUrl(ctx.url)} over HTTP`)
  const response = await safeFetch(ctx.url, {
    env: ctx.env,
    signal: AbortSignal.any([AbortSignal.timeout(probeTimeoutMs), ctx.abortSignal]),
  })
  const body = await readBodyWithLimit(response, maxBytes)
  return {
    htmlContent: decodeHtml(body, response.headers.get('content-type')),
    statusCode: response.status,
    screenshot: undefined,
    pdf: undefined,
    url: response.url || ctx.url,
  }
}

async function crawlPageWithBrowser(
  ctx: CrawlContext,
  opts: FetchPageOptions,
): Promise<Omit<CrawlPageResult, 'parsed'>> {
  const config = getServerConfig(ctx.env)
  const validation = validateUrl(ctx.url, ctx.env)
  if (!validation.ok) {
    throw new Error(`Disallowed navigation target "${truncateUrl(ctx.url)}": ${validation.reason}`)
  }

  return withBrowserPage(ctx.env, { timezoneId: config.crawler.browserTimezone }, async page => {
    await page.setRequestHandler(reqUrl => {
      if (ctx.abortSignal.aborted) {
        return 'aborted'
      }
      if ((reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) && !validateUrl(reqUrl, ctx.env).ok) {
        return 'blockedbyclient'
      }
      return 'allow'
    })

    const nav = await page.goto(validation.url.toString(), {
      timeoutMs: config.crawler.navigateTimeoutSec * 1000,
      waitUntil: 'domcontentloaded',
      waitForNetworkIdleMs: 5_000,
    })
    ctx.abortSignal.throwIfAborted()

    const htmlContent = await page.content()
    const screenshot =
      config.crawler.storeScreenshot && !opts.skipScreenshot
        ? await page.screenshot({
            type: 'jpeg',
            fullPage: config.crawler.fullPageScreenshot,
            quality: 80,
            timeoutMs: config.crawler.screenshotTimeoutSec * 1000,
          })
        : undefined

    const pdf =
      (config.crawler.storePdf || opts.forceStorePdf) && !opts.skipPdf
        ? await page.pdf({ printBackground: true })
        : undefined

    return {
      htmlContent,
      statusCode: nav.status ?? 200,
      screenshot,
      pdf,
      url: page.url(),
    }
  })
}

async function screenshotPrecrawledHtml(ctx: CrawlContext, htmlContent: string): Promise<Uint8Array | undefined> {
  const config = getServerConfig(ctx.env)
  if (!isBrowserConfigured(ctx.env) || !ctx.browserCrawlingEnabled || !config.crawler.storeScreenshot) {
    return undefined
  }
  try {
    return await withBrowserPage(ctx.env, { javaScriptEnabled: false, offline: true }, async page => {
      await page.setRequestHandler(reqUrl =>
        reqUrl.startsWith('data:') || reqUrl === 'about:blank' ? 'allow' : 'blockedbyclient',
      )
      await page.setContent(htmlContent, {
        timeoutMs: config.crawler.navigateTimeoutSec * 1000,
      })
      return page.screenshot({
        type: 'jpeg',
        fullPage: config.crawler.fullPageScreenshot,
        quality: 80,
        timeoutMs: config.crawler.screenshotTimeoutSec * 1000,
      })
    })
  } catch (error) {
    ctx.log.warn(`Failed to screenshot precrawled archive: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/** Fetches a page using a configured browser provider when enabled, falling back cleanly to HTTP fetch */
export async function fetchAndParsePage(ctx: CrawlContext, opts: FetchPageOptions): Promise<CrawlPageResult> {
  let page: Omit<CrawlPageResult, 'parsed'>
  if (opts.precrawledHtml !== undefined) {
    page = {
      htmlContent: opts.precrawledHtml,
      screenshot: await screenshotPrecrawledHtml(ctx, opts.precrawledHtml),
      pdf: undefined,
      statusCode: 200,
      url: ctx.url,
    }
  } else if (ctx.browserCrawlingEnabled && isBrowserConfigured(ctx.env)) {
    try {
      page = await crawlPageWithBrowser(ctx, opts)
    } catch (error) {
      ctx.log.warn(
        `Browser crawl failed for ${truncateUrl(ctx.url)}, falling back to HTTP fetch: ${error instanceof Error ? error.message : String(error)}`,
      )
      page = await fetchPageOverHttp(ctx)
    }
  } else {
    page = await fetchPageOverHttp(ctx)
  }

  const shouldSkipParse =
    opts.skipParse || (opts.skipParseOnRetryableStatus && shouldRetryCrawlStatusCode(page.statusCode))
  const parsed = shouldSkipParse ? null : await parseHtml(page.htmlContent, page.url, ctx.jobId)
  return { ...page, parsed }
}
