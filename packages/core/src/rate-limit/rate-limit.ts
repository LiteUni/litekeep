import type { RequestContext } from '../context/context'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getRateLimitIdentity } from '@liteuni/litekeep-shared/ratelimiting'
import { tooManyRequests } from '../errors/app-error'

export type { RateLimitConfig, RateLimitResult }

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

export async function enforceRateLimit(ctx: RequestContext, config: RateLimitConfig): Promise<void> {
  if (!getServerConfig(ctx.env).rateLimiting.enabled || !ctx.env.RATE_LIMITER) {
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

  const result = await checkRateLimit(ctx.env, config, identity)
  if (!result.allowed) {
    logger.warn(`Rate limit exceeded for ${identity} on action ${config.name}. Reset in ${result.resetInSeconds}s`)
    throw tooManyRequests(`Too many requests. Please try again in ${result.resetInSeconds} seconds.`)
  }
}
