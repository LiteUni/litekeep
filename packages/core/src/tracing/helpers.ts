import type { Span } from '@opentelemetry/api'
import { SpanStatusCode } from '@opentelemetry/api'
import { getTracer, withSpan } from './tracing'

const coreTracer = getTracer('@liteuni/litekeep-core')

export async function traceOperation<T>(operationName: string, fn: (span: Span) => Promise<T>): Promise<T> {
  return withSpan(coreTracer, operationName, {}, async span => {
    try {
      const result = await fn(span)
      span.setStatus({ code: SpanStatusCode.OK })
      return result
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  })
}
