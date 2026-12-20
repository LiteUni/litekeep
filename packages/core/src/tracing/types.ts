import type { Context, SpanKind } from '@opentelemetry/api'

export type TracingAttributeKey =
  | 'user.id'
  | 'user.role'
  | 'http.method'
  | 'http.route'
  | 'job.id'
  | 'job.priority'
  | 'job.runNumber'
  | 'job.groupId'
  | 'bookmark.id'
  | 'bookmark.url'
  | 'bookmark.domain'
  | 'bookmark.content.size'
  | 'bookmark.content.type'
  | 'asset.id'
  | 'asset.type'
  | 'asset.size'
  | 'crawler.forceStorePdf'
  | 'crawler.archiveFullPage'
  | 'crawler.offlineCopiesOnly'
  | 'crawler.skipScreenshot'
  | 'crawler.skipPdf'
  | 'crawler.hasPrecrawledArchive'
  | 'crawler.getContentType.statusCode'
  | 'crawler.contentType'
  | 'crawler.statusCode'
  | 'crawler.proxy'
  | 'crawler.cleanup.hasPage'
  | 'crawler.cleanup.pageClosed'
  | 'crawler.cleanup.contextClosed'
  | 'crawler.challenge.cleared'
  | 'crawler.challenge.waitMs'
  | 'db.system'
  | 'db.statement'
  | 'db.operation'
  | 'inference.tagging.numGeneratedTags'
  | 'inference.tagging.style'
  | 'inference.summary.size'
  | 'inference.lang'
  | 'inference.prompt.size'
  | 'inference.prompt.customCount'
  | 'inference.totalTokens'
  | 'inference.model'
  | 'inference.type'

export type TracingAttributes = Partial<Record<TracingAttributeKey, string | number | boolean>>

export interface SpanOptions {
  kind?: SpanKind
  attributes?: TracingAttributes
  links?: {
    context: { traceId: string; spanId: string; traceFlags: number }
  }[]
  parentContext?: Context
}

export type TracerName =
  | '@liteuni/litekeep-core'
  | '@liteuni/litekeep-server'
  | '@liteuni/litekeep-workers'
  | (string & {})
