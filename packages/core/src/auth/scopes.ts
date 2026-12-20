import type { AuthedContext, RequestContext } from '../context/context'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { apiKeyScopesGrantScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { forbidden } from '../errors/app-error'

export function hasRequiredApiKeyScopes(grantedScopes: ZApiKeyScope[], requiredScopes: ZApiKeyScope[]): boolean {
  return requiredScopes.every(requiredScope => apiKeyScopesGrantScope(grantedScopes, requiredScope))
}

export function assertApiKeyScope(ctx: RequestContext, scope: ZApiKeyScope): void {
  if (ctx.auth?.type === 'apiKey' && !apiKeyScopesGrantScope(ctx.auth.scopes, scope)) {
    throw forbidden(`API key does not have the required scope: ${scope}`)
  }
}

export function assertSessionOnly(ctx: AuthedContext): void {
  if (ctx.auth?.type === 'apiKey') {
    throw forbidden('API keys are not allowed for this endpoint')
  }
}

export function assertAdmin(ctx: AuthedContext): void {
  if (ctx.user.role !== 'admin') {
    throw forbidden('Only admins can perform this action')
  }
}
