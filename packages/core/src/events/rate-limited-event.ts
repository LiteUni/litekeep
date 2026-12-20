import type { EventLogType } from './types'
import { getRateLimitClient } from '@liteuni/litekeep-shared/ratelimiting'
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

async function checkAndEmit<F extends EventLogType>(
  eventName: F,
  dedupKey: string,
  windowMs: number,
  fields: EventFields<F>,
): Promise<void> {
  const rateLimitClient = await getRateLimitClient()
  if (rateLimitClient) {
    const result = await rateLimitClient.checkRateLimit(
      { name: `event_dedup_${eventName}`, windowMs, maxRequests: 1 },
      dedupKey,
    )
    if (!result.allowed) {
      return
    }
  } else if (!allowInMemoryEvent(dedupKey, windowMs)) {
    return
  }

  logEvent(eventName, fields)
}

export function emitRateLimitedEvent<F extends EventLogType>(
  eventName: F,
  dedupKey: string,
  windowMs: number,
  fields: EventFields<F>,
): void {
  void checkAndEmit(eventName, dedupKey, windowMs, fields).catch(() => {})
}
