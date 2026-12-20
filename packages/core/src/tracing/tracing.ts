import type {
  Attributes,
  Context,
  Span,
  SpanContext,
  SpanOptions,
  Tracer,
  TracerName,
  TracingAttributes,
} from './types'
import { SpanKind, SpanStatusCode } from './types'

const emptySpanContext: SpanContext = {
  traceId: '00000000000000000000000000000000',
  spanId: '0000000000000000',
  traceFlags: 0,
}

const noopSpan: Span = {
  setAttribute: () => noopSpan,
  setAttributes: () => noopSpan,
  addEvent: () => noopSpan,
  setStatus: () => noopSpan,
  recordException: () => {},
  end: () => {},
  spanContext: () => emptySpanContext,
}

const noopTracer: Tracer = {
  startActiveSpan<T>(_name: string, optionsOrFn: unknown, ctxOrFn?: unknown, fn?: (span: Span) => T): T {
    const callback = (
      typeof optionsOrFn === 'function' ? optionsOrFn : typeof ctxOrFn === 'function' ? ctxOrFn : fn
    ) as (span: Span) => T
    return callback(noopSpan)
  },
}

export async function initTracing(_serviceSuffix?: string): Promise<void> {}

export async function shutdownTracing(): Promise<void> {}

export function getTracer(_name: TracerName = '@liteuni/litekeep-core'): Tracer {
  return noopTracer
}

export function getActiveSpan(): Span | undefined {
  return undefined
}

export function getActiveContext(): Context {
  return {}
}

function resolveCallback<F>(optionsOrFn: SpanOptions | F, fn?: F): F {
  return (typeof optionsOrFn === 'function' ? optionsOrFn : fn) as F
}

export async function withSpan<T>(
  _tracerOrName: Tracer | TracerName,
  _spanName: string,
  optionsOrFn: SpanOptions | ((span: Span) => Promise<T>),
  fn?: (span: Span) => Promise<T>,
): Promise<T> {
  return resolveCallback(optionsOrFn, fn)(noopSpan)
}

export function withSpanSync<T>(
  _tracerOrName: Tracer | TracerName,
  _spanName: string,
  optionsOrFn: SpanOptions | ((span: Span) => T),
  fn?: (span: Span) => T,
): T {
  return resolveCallback(optionsOrFn, fn)(noopSpan)
}

export function addSpanEvent(_name: string, _attributes?: TracingAttributes): void {}

export function setSpanAttributes(_attributes: TracingAttributes): void {}

export function recordSpanError(_error: unknown, _attributes?: TracingAttributes): void {}

export function extractTraceContext(_carrier: Record<string, string | string[] | undefined>): Context {
  return {}
}

export function injectTraceContext(): Record<string, string> {
  return {}
}

export function runWithContext<T>(_ctx: Context, fn: () => T): T {
  return fn()
}

export { SpanKind, SpanStatusCode }
export type { Attributes, Context, Span, Tracer }
