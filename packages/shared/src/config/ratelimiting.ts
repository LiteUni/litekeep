import type { HttpRateLimiterConfig } from './providers'
import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis/cloudflare'

export interface RateLimitConfig {
  name: string
  windowMs: number
  maxRequests: number
}

export type RateLimitResult = { allowed: true } | { allowed: false; resetInSeconds: number }

export async function checkRedisRateLimit(
  limiter: HttpRateLimiterConfig,
  config: RateLimitConfig,
  key: string,
): Promise<RateLimitResult> {
  const redis = new Redis({
    url: limiter.endpointUrl,
    token: limiter.token ?? '',
    enableTelemetry: false,
  })
  const ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(config.maxRequests, `${config.windowMs} ms`),
    prefix: `litekeep:rl:${config.name}`,
    ephemeralCache: false,
    analytics: false,
    enableTelemetry: false,
  })
  const { success, reset } = await ratelimit.limit(key)
  if (!success) {
    const resetInSeconds = Math.max(1, Math.ceil((reset - Date.now()) / 1000))
    return { allowed: false, resetInSeconds }
  }
  return { allowed: true }
}

export interface RateLimitClient {
  checkRateLimit: (config: RateLimitConfig, key: string) => RateLimitResult | Promise<RateLimitResult>
  reset: (config: RateLimitConfig, key: string) => void | Promise<void>
  clear: () => void | Promise<void>
}

/** Key authenticated requests by user id so spoofable IP headers cannot bypass user buckets */
export function getRateLimitIdentity(opts: {
  userId?: string | null
  ip?: string | null
  internal?: boolean
}): string | null {
  if (opts.internal) {
    return null
  }
  if (opts.userId !== null && opts.userId !== undefined && opts.userId !== '') {
    return `user:${opts.userId}`
  }
  if (opts.ip !== null && opts.ip !== undefined && opts.ip !== '') {
    return `ip:${opts.ip}`
  }
  return null
}
