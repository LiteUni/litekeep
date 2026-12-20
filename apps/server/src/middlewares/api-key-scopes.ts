import type { AuthedVariables } from './context'
import type { ZApiKeyScopeAccess, ZApiKeyScopeResource } from '@liteuni/litekeep-shared/schemas/api-keys'
import { assertApiKeyScope } from '@liteuni/litekeep-core'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { createMiddleware } from 'hono/factory'

export function apiKeyScopeMiddleware(resource: ZApiKeyScopeResource, access: ZApiKeyScopeAccess) {
  const scope = getApiKeyScope(resource, access)
  return createMiddleware<{ Variables: AuthedVariables }>(async (c, next) => {
    assertApiKeyScope(c.var.ctx, scope)
    await next()
  })
}
