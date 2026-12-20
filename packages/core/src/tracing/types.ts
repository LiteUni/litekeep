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

export type Attributes = Record<string, string | number | boolean | undefined>
export type Context = Record<string, unknown>

export const SpanKind = {
  INTERNAL: 0,
  SERVER: 1,
  CLIENT: 2,
  PRODUCER: 3,
  CONSUMER: 4,
} as const
type SpanKindValue = (typeof SpanKind)[keyof typeof SpanKind]

export const SpanStatusCode = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
} as const
type SpanStatusCodeValue = (typeof SpanStatusCode)[keyof typeof SpanStatusCode]

export interface SpanContext {
  traceId: string
  spanId: string
  traceFlags: number
}

export interface Span {
  setAttribute: (key: string, value: string | number | boolean) => Span
  setAttributes: (attributes: Attributes) => Span
  addEvent: (name: string, attributes?: Attributes) => Span
  setStatus: (status: { code: SpanStatusCodeValue; message?: string }) => Span
  recordException: (error: unknown) => void
  end: () => void
  spanContext: () => SpanContext
}

export interface Tracer {
  startActiveSpan: <T>(name: string, optionsOrFn: unknown, ctxOrFn?: unknown, fn?: (span: Span) => T) => T
}

export interface SpanOptions {
  kind?: SpanKindValue
  attributes?: TracingAttributes
  links?: {
    context: SpanContext
  }[]
  parentContext?: Context
}

export type TracerName = '@liteuni/litekeep-core' | '@liteuni/litekeep-worker' | (string & {})
