import type { CommonEventLogFields, EventLog, EventLogType } from './types'
import { AsyncLocalStorage } from 'node:async_hooks'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { context, trace } from '@opentelemetry/api'
import { logs } from '@opentelemetry/api-logs'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs'
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'
import { OpenTelemetryTransportV3 } from '@opentelemetry/winston-transport'
import winston from 'winston'
import { AppError } from '../errors/app-error'

export interface EventContext {
  fields: Record<string, unknown>
  startTime: number
  error?: unknown
}

const eventLoggerStateKey = '__litekeep_event_logger_state__'

interface EventLoggerState {
  asyncStorage: AsyncLocalStorage<EventContext>
  winstonLogger: winston.Logger | null
  logProvider: LoggerProvider | null
  isInitialized: boolean
}

const globalState = globalThis as typeof globalThis & {
  [eventLoggerStateKey]?: EventLoggerState
}

const eventLoggerState: EventLoggerState = (globalState[eventLoggerStateKey] ??= {
  asyncStorage: new AsyncLocalStorage<EventContext>(),
  winstonLogger: null,
  logProvider: null,
  isInitialized: false,
})

export async function initEventLogger(serviceSuffix?: string): Promise<void> {
  if (eventLoggerState.isInitialized) {
    return
  }

  const config = serverConfig.eventLogs
  if (!config.enabled) {
    eventLoggerState.isInitialized = true
    return
  }

  const serviceName =
    serviceSuffix !== undefined && serviceSuffix.length > 0
      ? `${serverConfig.tracing.serviceName}-${serviceSuffix}`
      : serverConfig.tracing.serviceName

  logger.info(
    `Initializing wide event logger for ${serviceName} (OTLP export: ${config.otlpExport.enabled ? config.otlpExport.endpoint : 'disabled'})`,
  )

  const transports: winston.transport[] = [new winston.transports.Console()]

  if (config.otlpExport.enabled && config.otlpExport.endpoint !== undefined && config.otlpExport.endpoint !== '') {
    const resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      [ATTR_SERVICE_VERSION]: serverConfig.serverVersion ?? 'unknown',
    })

    const exporter = new OTLPLogExporter({
      url: config.otlpExport.endpoint,
    })

    eventLoggerState.logProvider = new LoggerProvider({
      resource,
      processors: [new BatchLogRecordProcessor({ exporter })],
    })

    logs.setGlobalLoggerProvider(eventLoggerState.logProvider)
    transports.push(new OpenTelemetryTransportV3())
  }

  eventLoggerState.winstonLogger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    transports,
  })

  eventLoggerState.isInitialized = true
}

export async function shutdownEventLogger(): Promise<void> {
  if (eventLoggerState.logProvider) {
    try {
      await eventLoggerState.logProvider.shutdown()
      logger.info('Event logger OTLP provider shut down')
    } catch (err) {
      logger.error('Error shutting down event logger OTLP provider:', err)
    } finally {
      eventLoggerState.logProvider = null
    }
  }
  if (eventLoggerState.winstonLogger) {
    eventLoggerState.winstonLogger.close()
    eventLoggerState.winstonLogger = null
  }
  eventLoggerState.isInitialized = false
}

export function addLogFields<T extends EventLogType = EventLogType>(
  fields: Partial<EventLogFields<T>> | Record<string, unknown>,
): void {
  const store = eventLoggerState.asyncStorage.getStore()
  if (!store) {
    return
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      store.fields[key] = value
    }
  }
}

export function recordEventLogFailure(err: unknown): void {
  const store = eventLoggerState.asyncStorage.getStore()
  if (!store) {
    return
  }
  store.error = err
}

function attachExceptionFields(fields: Record<string, unknown>, err: unknown): void {
  fields.outcome = 'failure'
  if (err instanceof Error) {
    fields['exception.type'] = err.constructor.name
    fields['exception.message'] = err.message
    if (err.stack !== undefined && err.stack !== '') {
      fields['exception.stacktrace'] = err.stack
    }
    if (err instanceof AppError) {
      fields['app.error_code'] = err.code
    }
  } else {
    fields['exception.type'] = typeof err
    fields['exception.message'] = String(err)
  }
}

export async function withEventLog<T, F extends EventLogType = EventLogType>(
  eventName: F,
  fn: () => Promise<T>,
  initialFields?: Partial<EventLogFields<F>>,
): Promise<T> {
  if (!eventLoggerState.winstonLogger) {
    return fn()
  }

  const eventCtx: EventContext = {
    fields: {
      timestamp: new Date().toISOString(),
      'event.name': eventName,
      actor: 'system',
      outcome: 'success',
      ...initialFields,
    },
    startTime: Date.now(),
  }

  const activeSpan = trace.getActiveSpan()
  if (activeSpan) {
    const spanCtx = activeSpan.spanContext()
    eventCtx.fields.trace_id = spanCtx.traceId
    eventCtx.fields.span_id = spanCtx.spanId
  }

  return eventLoggerState.asyncStorage.run(eventCtx, async () => {
    try {
      return await fn()
    } catch (err) {
      eventCtx.error = err
      throw err
    } finally {
      eventCtx.fields.duration = (Date.now() - eventCtx.startTime) / 1000
      const hasError = eventCtx.error !== undefined
      if (hasError) {
        attachExceptionFields(eventCtx.fields, eventCtx.error)
      }
      const winstonLogger = eventLoggerState.winstonLogger
      if (winstonLogger !== null) {
        const activeCtx = context.active()
        context.with(activeCtx, () => {
          winstonLogger.log(hasError ? 'error' : 'info', {
            ...eventCtx.fields,
          })
        })
      }
    }
  })
}

type EventLogFields<F extends EventLogType> = Omit<Extract<EventLog, { 'event.name': F }>, 'event.name'> &
  Partial<Omit<CommonEventLogFields, 'event.name'>>

export function logEvent(event: EventLog): void
export function logEvent<F extends EventLogType>(name: F, fields: EventLogFields<F>): void
export function logEvent(...args: [EventLog] | [EventLogType, Record<string, unknown>]): void {
  if (!eventLoggerState.winstonLogger) {
    return
  }

  const record: Record<string, unknown> = args.length === 1 ? { ...args[0] } : { 'event.name': args[0], ...args[1] }

  // Emit within the active OTel context so OTLP transport correlates with the active trace/span
  const activeCtx = context.active()
  context.with(activeCtx, () => {
    eventLoggerState.winstonLogger!.log('info', record)
  })
}
