import type { ReaderViewAssessment } from './reader-view-assessment'
import type { SiteAdapter } from './sites'
import logger from '@liteuni/litekeep-shared/logger'
import { zReaderViewReasonSchema, zReaderViewStatusSchema } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { z } from 'zod'
import { isValidMetadataValue, normalizeMetadata } from './html-metadata'
import { preprocessHtmlForMetadata } from './html-preprocess'
import { buildMetascraperParser } from './metascraper-parser'
import { getSiteAdapters } from './sites'

const parseHtmlMetadataSchema = z.looseObject({
  title: z.string().nullish(),
  description: z.string().nullish(),
  image: z.string().nullish(),
  logo: z.string().nullish(),
  author: z.string().nullish(),
  publisher: z.string().nullish(),
  datePublished: z.string().nullish(),
  dateModified: z.string().nullish(),
})

const parseHtmlOutputSchema = z.object({
  metadata: parseHtmlMetadataSchema,
  readableContent: z.object({ content: z.string() }).nullable(),
  contentProvidedByAdapter: z.boolean().optional(),
  readerViewAssessment: z
    .object({
      status: zReaderViewStatusSchema,
      score: z.number().int().min(0).max(100),
      reasons: z.array(zReaderViewReasonSchema),
      classifierVersion: z.number().int().positive(),
    })
    .nullable(),
})

export type ParseHtmlOutput = z.infer<typeof parseHtmlOutputSchema>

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
  const { extractReadableContent, sanitizeProvidedContent } = await import('./readable-content')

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
  const extracted = extractReadableContent(htmlContent, url, {
    alreadyPreprocessed: true,
  })
  return { ...extracted, contentProvidedByAdapter: false }
}

/** Parses page metadata and readable content in-isolate without spawning a subprocess */
export async function parseHtml(
  rawHtml: string,
  url: string,
  jobId: string,
  options?: { metadataOnly?: boolean },
): Promise<ParseHtmlOutput> {
  const siteAdapters = getSiteAdapters(url)
  const [{ htmlContent, replacementCount, replacedBytes }, metascraperParser] = await Promise.all([
    Promise.resolve(preprocessHtmlForMetadata(rawHtml)),
    buildMetascraperParser(siteAdapters),
  ])
  if (replacementCount > 0) {
    logger.info(
      `[Crawler][${jobId}] Replaced ${replacementCount} embedded audio/video data URIs (${replacedBytes} bytes) before parsing`,
    )
  }

  const rawMeta = await metascraperParser({
    url,
    html: htmlContent,
    validateUrl: false,
    validate: isValidMetadataValue,
  })
  const metadata = normalizeMetadata(rawMeta)

  const contentResult = options?.metadataOnly
    ? { readableContent: null, contentProvidedByAdapter: false, readerViewAssessment: null }
    : await resolvePageContent(siteAdapters, htmlContent, url, jobId)

  return parseHtmlOutputSchema.parse({
    metadata,
    readableContent: contentResult.readableContent,
    contentProvidedByAdapter: contentResult.contentProvidedByAdapter,
    readerViewAssessment: contentResult.readerViewAssessment,
  })
}
