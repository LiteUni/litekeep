import type { RequestContext } from '../context/context'
import type { RateLimitConfig } from '@liteuni/litekeep-shared/ratelimiting'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getRateLimitClient, getRateLimitIdentity } from '@liteuni/litekeep-shared/ratelimiting'
import { tooManyRequests } from '../errors/app-error'

export type { RateLimitConfig }

export async function enforceRateLimit(ctx: RequestContext, config: RateLimitConfig): Promise<void> {
  if (!serverConfig.rateLimiting.enabled) {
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

  const rateLimitClient = await getRateLimitClient()
  if (!rateLimitClient) {
    return
  }

  const key = `${identity}:${config.name}`
  const result = await rateLimitClient.checkRateLimit(config, key)
  if (!result.allowed) {
    logger.warn(`Rate limit exceeded for ${identity} on action ${config.name}. Reset in ${result.resetInSeconds}s`)
    throw tooManyRequests(`Too many requests. Please try again in ${result.resetInSeconds} seconds.`)
  }
}
