import type { CommonEventLogFields, EventLog, EventLogType } from './types'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { AsyncLocalStorage } from 'node:async_hooks'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { AppError } from '../errors/app-error'

export interface EventContext {
  fields: Record<string, unknown>
  startTime: number
  error?: unknown
}

const eventLoggerStateKey = '__litekeep_event_logger_state__'

interface EventLoggerState {
  asyncStorage: AsyncLocalStorage<EventContext>
  enabled: boolean
}

const globalState = globalThis as typeof globalThis & {
  [eventLoggerStateKey]?: EventLoggerState
}

const eventLoggerState: EventLoggerState = (globalState[eventLoggerStateKey] ??= {
  asyncStorage: new AsyncLocalStorage<EventContext>(),
  enabled: false,
})

function emitRecord(level: 'info' | 'error', record: Record<string, unknown>): void {
  const line = JSON.stringify(record)
  if (level === 'error') {
    console.error(line)
  } else {
    // oxlint-disable-next-line eslint/no-console
    console.log(line)
  }
}

export async function initEventLogger(_serviceSuffix?: string, env?: LitekeepEnv): Promise<void> {
  eventLoggerState.enabled = getServerConfig(env).eventLogs.enabled
}

export async function shutdownEventLogger(): Promise<void> {
  eventLoggerState.enabled = false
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
  if (!eventLoggerState.enabled) {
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
      emitRecord(hasError ? 'error' : 'info', { ...eventCtx.fields })
    }
  })
}

type EventLogFields<F extends EventLogType> = Omit<Extract<EventLog, { 'event.name': F }>, 'event.name'> &
  Partial<Omit<CommonEventLogFields, 'event.name'>>

export function logEvent(event: EventLog): void
export function logEvent<F extends EventLogType>(name: F, fields: EventLogFields<F>): void
export function logEvent(...args: [EventLog] | [EventLogType, Record<string, unknown>]): void {
  if (!eventLoggerState.enabled) {
    return
  }

  const record: Record<string, unknown> =
    args.length === 1
      ? { timestamp: new Date().toISOString(), ...args[0] }
      : { timestamp: new Date().toISOString(), 'event.name': args[0], ...args[1] }

  emitRecord('info', record)
}
