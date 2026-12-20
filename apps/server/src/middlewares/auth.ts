import type { AuthedVariables, ServerVariables } from './context'
import { requireAdminContext, requireAuthedContext } from '@liteuni/litekeep-core'
import { createMiddleware } from 'hono/factory'

export const authMiddleware = createMiddleware<{ Variables: ServerVariables & AuthedVariables }>(async (c, next) => {
  c.set('ctx', requireAuthedContext(c.var.ctx))
  await next()
})

export const adminAuthMiddleware = createMiddleware<{ Variables: ServerVariables & AuthedVariables }>(
  async (c, next) => {
    c.set('ctx', requireAdminContext(c.var.ctx))
    await next()
  },
)
