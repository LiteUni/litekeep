import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import 'dotenv/config'

/**
 * Adhoc crawl CLI: drives the REAL crawlPage() browser-fetch path without the
 * queue, DB job, or downstream (inference/search/archival) machinery. Meant for
 * manual debugging and for the crawler A/B test (021-crawler-stealth-ab-test).
 *
 * DB safety: crawlPage() does NOT read or write any app data (the per-user
 * browserCrawlingEnabled lookup happens in runCrawler and the
 * asset/bookmark/search/webhook writes live in downstream functions, none of
 * which this CLI calls). BUT importing the crawler module
 * transitively opens a SQLite connection (packages/db/drizzle.ts) against
 * DATA_DIR. To guarantee we never touch the real DB, this bootstrap repoints
 * DATA_DIR at a throwaway temp dir BEFORE any app module is imported. Set
 * LITEKEEP_ADHOC_USE_REAL_DB=1 to opt out and use the configured DB instead.
 *
 * The two anti-detection levers are controlled purely by env, so the test
 * driver can flip them per attempt:
 *   BROWSER_WEB_URL                      -> which Chrome container (flags arm)
 *   REBROWSER_PATCHES_RUNTIME_FIX_MODE   -> "0" disables the rebrowser patch
 *
 * Usage:
 *   BROWSER_WEB_URL=http://127.0.0.1:9222 \
 *     tsx scripts/crawlAdhoc.ts --url https://example.com --repeats 3 \
 *       --arm baseline --out results.jsonl
 *   (use 127.0.0.1, not localhost, because Chrome DevTools host check rejects [::1])
 */

// Repoint the DB at a throwaway location before importing anything that pulls
// in @liteuni/litekeep-db. Static imports above are node built-ins + dotenv only.
if (process.env.LITEKEEP_ADHOC_USE_REAL_DB !== '1') {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'litekeep-adhoc-'))
  process.env.DATA_DIR = scratch
  process.env.ASSETS_DIR = path.join(scratch, 'assets')
  mkdirSync(process.env.ASSETS_DIR, { recursive: true })
  // Must be synchronous since exit handlers cannot await async cleanup.
  process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))
}

// Interstitial-only markers: strings that appear on an actual challenge/block
// PAGE, not merely in the bot-management scripts (e.g. /cdn-cgi/challenge-platform,
// px-captcha, _px3) that Cloudflare/PerimeterX inject on normal pages too. Using
// those loose tokens false-positives real content as blocked. Matched
// case-insensitively; only trusted when the page is also small (see scoreHtml).
const BLOCK_MARKERS = [
  'just a moment',
  'checking your browser',
  'attention required! | cloudflare',
  'enable javascript and cookies to continue',
  'verify you are human',
  'geo.captcha-delivery.com',
  'please verify you are a human',
]

// A challenge interstitial is small; real content pages are large. Above this
// size we trust a 200 as real even if a marker substring happens to appear.
const INTERSTITIAL_MAX_BYTES = 100_000

function scoreHtml(statusCode: number, html: string): { blocked: boolean; marker: string | null } {
  // Status is the primary, low-false-positive signal.
  if (statusCode === 403 || statusCode === 429 || statusCode === 503) {
    const lower = html.toLowerCase()
    return {
      blocked: true,
      marker: BLOCK_MARKERS.find(m => lower.includes(m)) ?? 'status',
    }
  }
  const lower = html.toLowerCase()
  const marker = BLOCK_MARKERS.find(m => lower.includes(m)) ?? null
  // Only treat a 2xx as blocked if it looks like a small interstitial.
  const blocked = marker !== null && html.length < INTERSTITIAL_MAX_BYTES
  return { blocked, marker: blocked ? marker : null }
}

interface AdhocCrawlRecord {
  arm: string
  url: string
  finalUrl: string | null
  rep: number
  status: number | null
  blocked: boolean | null
  marker: string | null
  htmlLen: number
  hasScreenshot: boolean
  hasPdf: boolean
  latencyMs: number
  error: string | null
}

async function runSingleAdhocAttempt(params: {
  crawlPage: typeof import('../workers/crawler/localCrawler').crawlPage
  crawlLogger: typeof import('../workers/crawler/common').crawlLogger
  runProxy: ReturnType<typeof import('../network').selectRunProxies>
  arm: string
  url: string
  safeUrl: string
  rep: number
  timeoutMs: number
  pdf: boolean
  screenshotDir?: string
}): Promise<AdhocCrawlRecord> {
  const jobId = `adhoc-${params.arm}-${params.safeUrl}-${params.rep}`
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), params.timeoutMs)
  const startedAt = Date.now()
  try {
    const res = await params.crawlPage(
      {
        jobId,
        bookmarkId: 'adhoc',
        userId: 'adhoc',
        url: params.url,
        abortSignal: abort.signal,
        runProxy: params.runProxy,
        browserCrawlingEnabled: true,
        log: params.crawlLogger(jobId),
      },
      { forceStorePdf: params.pdf },
    )
    const { blocked, marker } = scoreHtml(res.statusCode, res.htmlContent)
    if (params.screenshotDir !== undefined && params.screenshotDir.length > 0 && res.screenshot !== undefined) {
      writeFileSync(
        path.join(params.screenshotDir, `${params.arm}-${params.safeUrl}-${params.rep}.jpg`),
        res.screenshot,
      )
    }
    return {
      arm: params.arm,
      url: params.url,
      finalUrl: res.url,
      rep: params.rep,
      status: res.statusCode,
      blocked,
      marker,
      htmlLen: res.htmlContent.length,
      hasScreenshot: res.screenshot !== undefined,
      hasPdf: res.pdf !== undefined,
      latencyMs: Date.now() - startedAt,
      error: null,
    }
  } catch (e) {
    return {
      arm: params.arm,
      url: params.url,
      finalUrl: null,
      rep: params.rep,
      status: null,
      blocked: null,
      marker: null,
      htmlLen: 0,
      hasScreenshot: false,
      hasPdf: false,
      latencyMs: Date.now() - startedAt,
      error: e instanceof Error ? e.message : String(e),
    }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  // Dynamic imports so the DATA_DIR override above takes effect first.
  const { default: serverConfig } = await import('@liteuni/litekeep-shared/config')
  const { selectRunProxies } = await import('../network')
  const { CrawlerWorker } = await import('../workers/crawlerWorker')
  const { crawlLogger } = await import('../workers/crawler/common')
  const { crawlPage } = await import('../workers/crawler/localCrawler')

  const { values } = parseArgs({
    options: {
      url: { type: 'string', multiple: true },
      repeats: { type: 'string', default: '1' },
      arm: { type: 'string', default: 'unlabeled' },
      out: { type: 'string' },
      pdf: { type: 'boolean', default: false },
      'screenshot-dir': { type: 'string' },
      'timeout-sec': { type: 'string', default: '60' },
    },
  })

  const urls = values.url ?? []
  if (urls.length === 0) {
    console.error('No --url provided. Example: tsx scripts/crawlAdhoc.ts --url https://example.com')
    process.exit(2)
  }
  const repeats = Number(values.repeats)
  const timeoutMs = Number(values['timeout-sec']) * 1000
  const screenshotDir = values['screenshot-dir']
  if (screenshotDir !== undefined && screenshotDir.length > 0) {
    mkdirSync(screenshotDir, { recursive: true })
  }

  console.error(
    `[adhoc] arm=${values.arm} browser=${serverConfig.crawler.browserWebUrl ?? '(browserless)'} ` +
      `rebrowserFix=${process.env.REBROWSER_PATCHES_RUNTIME_FIX_MODE === '0' ? 'off' : 'on'} ` +
      `db=${process.env.LITEKEEP_ADHOC_USE_REAL_DB === '1' ? 'REAL' : 'scratch'}`,
  )

  await CrawlerWorker.prepareForAdhoc()

  const runProxy = selectRunProxies()
  const lines: string[] = []

  for (const url of urls) {
    const safeUrl = url.replace(/[^a-z0-9]+/gi, '_').slice(0, 80)
    for (let rep = 0; rep < repeats; rep++) {
      const record = await runSingleAdhocAttempt({
        crawlPage,
        crawlLogger,
        runProxy,
        arm: values.arm,
        url,
        safeUrl,
        rep,
        timeoutMs,
        pdf: values.pdf,
        screenshotDir,
      })
      lines.push(JSON.stringify(record))
      console.error(
        `[adhoc] ${values.arm} ${url} rep=${rep} -> status=${record.status} blocked=${record.blocked} marker=${record.marker ?? '-'} htmlLen=${record.htmlLen}`,
      )
    }
  }

  const output = `${lines.join('\n')}\n`
  if (values.out !== undefined && values.out.length > 0) {
    appendFileSync(values.out, output)
  } else {
    process.stdout.write(output)
  }

  process.exit(0)
}

void main()
