import type { EventLogType } from './types'
import { logEvent } from './logger'

type EventFields<F extends EventLogType> = Parameters<typeof logEvent<F>>[1]

const seenInMemory = new Map<string, number>()

function allowInMemoryEvent(dedupKey: string, windowMs: number): boolean {
  const now = Date.now()
  const expiry = seenInMemory.get(dedupKey)
  if (expiry !== undefined && expiry > now) {
    return false
  }
  seenInMemory.set(dedupKey, now + windowMs)
  if (seenInMemory.size <= 1000) {
    return true
  }
  for (const [k, exp] of seenInMemory) {
    if (exp <= now) {
      seenInMemory.delete(k)
    }
  }
  return true
}

export function emitRateLimitedEvent<F extends EventLogType>(
  eventName: F,
  dedupKey: string,
  windowMs: number,
  fields: EventFields<F>,
): void {
  if (!allowInMemoryEvent(dedupKey, windowMs)) {
    return
  }
  logEvent(eventName, fields)
}
