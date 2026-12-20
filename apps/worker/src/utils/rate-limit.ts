import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import { getServerConfig } from '@liteuni/litekeep-shared/config'

export async function checkRateLimit(env: LitekeepEnv, config: RateLimitConfig, key: string): Promise<RateLimitResult> {
  if (!getServerConfig(env).rateLimiting.enabled || !env.RATE_LIMITER) {
    return { allowed: true }
  }
  const result = await env.RATE_LIMITER.limit({ key: `${key}:${config.name}` })
  if (!result.success) {
    return { allowed: false, resetInSeconds: Math.max(1, Math.ceil(config.windowMs / 1000)) }
  }
  return { allowed: true }
}
