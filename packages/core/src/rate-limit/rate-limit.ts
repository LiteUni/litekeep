import type { RequestContext } from '../context/context'
import type { LitekeepEnv, RateLimiterProviderConfig } from '@liteuni/litekeep-shared/config'
import type { RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import { getServerConfig, resolveRateLimiterConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { checkRedisRateLimit, getRateLimitIdentity } from '@liteuni/litekeep-shared/ratelimiting'
import { tooManyRequests } from '../errors/app-error'

export type { RateLimitConfig, RateLimitResult }

async function evaluateRateLimit(
  limiterConfig: RateLimiterProviderConfig,
  config: RateLimitConfig,
  key: string,
): Promise<RateLimitResult> {
  if (limiterConfig.kind === 'redis-rest') {
    return checkRedisRateLimit(limiterConfig, config, key)
  }
  const result = await limiterConfig.binding.limit({ key: `${key}:${config.name}` })
  if (!result.success) {
    return { allowed: false, resetInSeconds: Math.max(1, Math.ceil(config.windowMs / 1000)) }
  }
  return { allowed: true }
}

export async function checkRateLimit(env: LitekeepEnv, config: RateLimitConfig, key: string): Promise<RateLimitResult> {
  if (!getServerConfig(env).rateLimiting.enabled) {
    return { allowed: true }
  }
  const limiterConfig = resolveRateLimiterConfig(env)
  if (!limiterConfig) {
    return { allowed: true }
  }
  return evaluateRateLimit(limiterConfig, config, key)
}

export async function enforceRateLimit(ctx: RequestContext, config: RateLimitConfig): Promise<void> {
  if (!getServerConfig(ctx.env).rateLimiting.enabled) {
    return
  }
  const limiterConfig = resolveRateLimiterConfig(ctx.env)
  if (!limiterConfig) {
    return
  }

  const identity = getRateLimitIdentity({
    userId: ctx.user?.id,
    ip: ctx.req.ip,
    internal: ctx.auth?.type === 'internal',
  })

  if (identity === null || identity.length === 0) {
    return
  }

  const result = await evaluateRateLimit(limiterConfig, config, identity)
  if (!result.allowed) {
    logger.warn(`Rate limit exceeded for ${identity} on action ${config.name}. Reset in ${result.resetInSeconds}s`)
    throw tooManyRequests(`Too many requests. Please try again in ${result.resetInSeconds} seconds.`)
  }
}
