import type { ReaderViewAssessment } from '../workers/utils/html/readerViewAssessment'
import type { SiteAdapter } from '../workers/utils/html/sites/types'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import logger from '@liteuni/litekeep-shared/logger'
import winston from 'winston'
import { isValidMetadataValue, normalizeMetadata } from '../workers/utils/html/htmlMetadata'
import { preprocessHtmlForMetadata } from '../workers/utils/html/htmlPreprocess'
import { buildMetascraperParser } from '../workers/utils/html/metascraperParser'
import {
  parseSubprocessErrorSchema,
  parseSubprocessInputSchema,
  parseSubprocessOutputSchema,
} from '../workers/utils/html/parseHtmlSubprocessIpc'
import { getSiteAdapters } from '../workers/utils/html/sites'

// Redirect all log output to stderr so it doesn't interfere with the JSON protocol on stdout.
logger.clear()
logger.add(new winston.transports.Stream({ stream: process.stderr }))

async function readStdinBuffer(): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin as AsyncIterable<Uint8Array | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

async function resolvePageContent(
  siteAdapters: SiteAdapter[],
  htmlContent: string,
  url: string,
  jobId: string,
): Promise<{
  readableContent: { content: string } | null
  contentProvidedByAdapter: boolean
  readerViewAssessment: ReaderViewAssessment | null
}> {
  // Loaded on demand: jsdom and Defuddle are slow to load, and metadata-only
  // runs don't need them.
  const { extractReadableContent, sanitizeProvidedContent } = await import('../workers/utils/html/readableContent')

  // A site adapter can provide the content itself (e.g. Reddit, from its
  // API), which skips extraction. A failing adapter falls back to
  // extraction.
  let providedContent: string | null = null
  for (const adapter of siteAdapters) {
    if (!adapter.provideContent) {
      continue
    }
    try {
      providedContent = await adapter.provideContent(url)
    } catch (e) {
      logger.warn(
        `[Crawler][${jobId}] The ${adapter.id} site adapter failed to provide content, falling back to extraction: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
    if (providedContent !== null && providedContent.length > 0) {
      break
    }
  }
  if (providedContent !== null && providedContent.length > 0) {
    const extracted = sanitizeProvidedContent(providedContent, htmlContent, url, {
      alreadyPreprocessed: true,
    })
    return { ...extracted, contentProvidedByAdapter: true }
  }
  logger.info(`[Crawler][${jobId}] Will attempt to extract readable content ...`)
  const extracted = extractReadableContent(htmlContent, url, {
    alreadyPreprocessed: true,
  })
  logger.info(`[Crawler][${jobId}] Done extracting readable content.`)
  return { ...extracted, contentProvidedByAdapter: false }
}

async function main() {
  const input = parseSubprocessInputSchema.parse(JSON.parse((await readStdinBuffer()).toString()))
  const { htmlPath, url, jobId, metadataOnly } = input
  const siteAdapters = getSiteAdapters(url)
  const [{ htmlContent, replacementCount, replacedBytes }, metascraperParser] = await Promise.all([
    readFile(htmlPath, 'utf8').then(rawHtml => preprocessHtmlForMetadata(rawHtml)),
    buildMetascraperParser(siteAdapters),
  ])
  if (replacementCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Replaced ${replacementCount} embedded audio/video data URIs (${replacedBytes} bytes) before parsing.`,
    )
  }

  logger.info(`[Crawler][${jobId}] Will attempt to extract metadata from page ...`)

  // Run metascraper
  const rawMeta = await metascraperParser({
    url,
    html: htmlContent,
    validateUrl: false,
    validate: isValidMetadataValue,
  })
  const meta = normalizeMetadata(rawMeta)

  logger.info(`[Crawler][${jobId}] Done extracting metadata from the page.`)

  const contentResult = metadataOnly
    ? { readableContent: null, contentProvidedByAdapter: false, readerViewAssessment: null }
    : await resolvePageContent(siteAdapters, htmlContent, url, jobId)

  const output = parseSubprocessOutputSchema.parse({
    metadata: meta,
    readableContent: contentResult.readableContent,
    contentProvidedByAdapter: contentResult.contentProvidedByAdapter,
    readerViewAssessment: contentResult.readerViewAssessment,
  })

  // Write the result as JSON to stdout
  process.stdout.write(JSON.stringify(output))
}

main().catch(async (err: unknown) => {
  const errorOutput = parseSubprocessErrorSchema.parse({
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  })

  const json = JSON.stringify(errorOutput)
  if (!process.stdout.write(json)) {
    await new Promise<void>(resolve => process.stdout.once('drain', resolve))
  }

  process.exitCode = 1
})
