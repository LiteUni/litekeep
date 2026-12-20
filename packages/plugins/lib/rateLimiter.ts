import type { RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import type { RateLimiterAbstract } from 'rate-limiter-flexible'
import { RateLimiterRes } from 'rate-limiter-flexible'

export function getRateLimiterCacheKey(config: RateLimitConfig): string {
  return `${config.name}:${config.windowMs}:${config.maxRequests}`
}

export async function consumeRateLimit(
  limiter: RateLimiterAbstract,
  key: string,
  onStoreError?: (error: unknown) => void,
): Promise<RateLimitResult> {
  if (!key) {
    return { allowed: true }
  }

  try {
    await limiter.consume(key)
    return { allowed: true }
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return {
        allowed: false,
        resetInSeconds: Math.max(1, Math.ceil(error.msBeforeNext / 1000)),
      }
    }
    if (onStoreError) {
      onStoreError(error)
      return { allowed: true }
    }
    throw error
  }
}
