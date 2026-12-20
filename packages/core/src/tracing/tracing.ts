import type { SpanOptions, TracerName, TracingAttributes } from './types'
import type { Attributes, Context, Span, Tracer } from '@opentelemetry/api'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } from '@opentelemetry/sdk-trace-base'
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'

let tracerProvider: NodeTracerProvider | null = null
let isInitialized = false

export async function initTracing(serviceSuffix?: string): Promise<void> {
  if (isInitialized) {
    return
  }

  const config = serverConfig.tracing
  if (!config.enabled) {
    isInitialized = true
    return
  }

  const serviceName =
    serviceSuffix !== undefined && serviceSuffix.length > 0
      ? `${config.serviceName}-${serviceSuffix}`
      : config.serviceName

  logger.info(
    `Initializing OpenTelemetry tracing for service: ${serviceName}, endpoint: ${config.otlpTracesEndpoint ?? 'none'}, sampleRate: ${config.sampleRate}`,
  )

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: serverConfig.serverVersion ?? 'unknown',
  })

  const sampler = new ParentBasedSampler({
    root: new TraceIdRatioBasedSampler(config.sampleRate),
  })

  const spanProcessors = []
  if (config.otlpTracesEndpoint !== undefined && config.otlpTracesEndpoint.length > 0) {
    spanProcessors.push(new BatchSpanProcessor(new OTLPTraceExporter({ url: config.otlpTracesEndpoint })))
  } else {
    logger.warn(
      'OTEL_TRACING_ENABLED is true but OTEL_EXPORTER_OTLP_TRACES_ENDPOINT is not set. Spans will be sampled but not exported.',
    )
  }

  tracerProvider = new NodeTracerProvider({
    resource,
    sampler,
    spanProcessors,
  })

  tracerProvider.register()
  isInitialized = true
}

export async function shutdownTracing(): Promise<void> {
  if (!tracerProvider) {
    return
  }

  try {
    await tracerProvider.shutdown()
    logger.info('OpenTelemetry tracing shut down')
  } catch (err) {
    logger.error('Error shutting down OpenTelemetry tracing:', err)
  } finally {
    tracerProvider = null
    isInitialized = false
  }
}

export function getTracer(name: TracerName = '@liteuni/litekeep-core'): Tracer {
  return trace.getTracer(name, serverConfig.serverVersion ?? 'unknown')
}

export function getActiveSpan(): Span | undefined {
  return trace.getActiveSpan()
}

export function getActiveContext(): Context {
  return context.active()
}

function buildSpanConfig(options: SpanOptions) {
  return {
    kind: options.kind ?? SpanKind.INTERNAL,
    attributes: options.attributes as Attributes | undefined,
    links: options.links?.map(link => ({
      context: {
        ...link.context,
        isRemote: true,
      },
    })),
  }
}

function resolveSpanArgs<F>(tracerOrName: Tracer | TracerName, optionsOrFn: SpanOptions | F, fn?: F) {
  const tracer = typeof tracerOrName === 'string' ? getTracer(tracerOrName) : tracerOrName
  const options: SpanOptions = typeof optionsOrFn === 'function' ? {} : (optionsOrFn as SpanOptions)
  const callback = (typeof optionsOrFn === 'function' ? optionsOrFn : fn) as F
  return {
    tracer,
    spanConfig: buildSpanConfig(options),
    parentContext: options.parentContext ?? context.active(),
    callback,
  }
}

function recordErrorOnSpan(span: Span, err: unknown): void {
  span.setStatus({
    code: SpanStatusCode.ERROR,
    message: err instanceof Error ? err.message : String(err),
  })
  span.recordException(err instanceof Error ? err : new Error(String(err)))
}

export async function withSpan<T>(
  tracerOrName: Tracer | TracerName,
  spanName: string,
  optionsOrFn: SpanOptions | ((span: Span) => Promise<T>),
  fn?: (span: Span) => Promise<T>,
): Promise<T> {
  const { tracer, spanConfig, parentContext, callback } = resolveSpanArgs(tracerOrName, optionsOrFn, fn)

  return tracer.startActiveSpan(spanName, spanConfig, parentContext, async (span: Span) => {
    try {
      const result = await callback(span)
      span.setStatus({ code: SpanStatusCode.OK })
      return result
    } catch (err) {
      recordErrorOnSpan(span, err)
      throw err
    } finally {
      span.end()
    }
  })
}

export function withSpanSync<T>(
  tracerOrName: Tracer | TracerName,
  spanName: string,
  optionsOrFn: SpanOptions | ((span: Span) => T),
  fn?: (span: Span) => T,
): T {
  const { tracer, spanConfig, parentContext, callback } = resolveSpanArgs(tracerOrName, optionsOrFn, fn)

  return tracer.startActiveSpan(spanName, spanConfig, parentContext, (span: Span) => {
    try {
      const result = callback(span)
      span.setStatus({ code: SpanStatusCode.OK })
      return result
    } catch (err) {
      recordErrorOnSpan(span, err)
      throw err
    } finally {
      span.end()
    }
  })
}

export function addSpanEvent(name: string, attributes?: TracingAttributes): void {
  const span = trace.getActiveSpan()
  if (span) {
    span.addEvent(name, attributes)
  }
}

export function setSpanAttributes(attributes: TracingAttributes): void {
  const span = trace.getActiveSpan()
  if (span) {
    span.setAttributes(attributes)
  }
}

export function recordSpanError(error: unknown, attributes?: TracingAttributes): void {
  const span = trace.getActiveSpan()
  if (span) {
    if (attributes) {
      span.setAttributes(attributes)
    }
    recordErrorOnSpan(span, error)
  }
}

export function extractTraceContext(carrier: Record<string, string | string[] | undefined>): Context {
  return propagation.extract(context.active(), carrier)
}

export function injectTraceContext(): Record<string, string> {
  const carrier: Record<string, string> = {}
  propagation.inject(context.active(), carrier)
  return carrier
}

export function runWithContext<T>(ctx: Context, fn: () => T): T {
  return context.with(ctx, fn)
}

export { SpanKind, SpanStatusCode }
export type { Attributes, Context, Span, Tracer }
