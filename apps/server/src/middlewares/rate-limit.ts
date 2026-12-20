import type { ServerVariables } from './context'
import type { RateLimitConfig } from '@liteuni/litekeep-core'
import { enforceRateLimit } from '@liteuni/litekeep-core'
import { createMiddleware } from 'hono/factory'

export function createRateLimitMiddleware(config: RateLimitConfig) {
  return createMiddleware<{ Variables: ServerVariables }>(async (c, next) => {
    await enforceRateLimit(c.var.ctx, config)
    await next()
  })
}
