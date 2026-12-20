import type { DB } from '@liteuni/litekeep-db'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { db as defaultDb } from '@liteuni/litekeep-db'
import serverConfig from '@liteuni/litekeep-shared/config'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { forbidden, unauthorized } from '../errors/app-error'

export interface ContextUser {
  id: string
  name?: string | null
  email?: string | null
  role: 'admin' | 'user' | null
}

export type RequestAuth =
  | {
      type: 'apiKey'
      keyId: string
      scopes: ZApiKeyScope[]
    }
  | { type: 'session' }
  | { type: 'internal' }
  | null

export interface RequestContext {
  user: ContextUser | null
  auth?: RequestAuth
  db: DB
  req: {
    ip: string | null
  }
}

export interface AuthedContext extends RequestContext {
  user: ContextUser
}

export interface CreateRequestContextOptions {
  user?: ContextUser | null
  auth?: RequestAuth
  db?: DB
  ip?: string | null
}

export function createRequestContext(options: CreateRequestContextOptions = {}): RequestContext {
  return {
    user: options.user ?? null,
    auth: options.auth ?? null,
    db: options.db ?? defaultDb,
    req: {
      ip: options.ip ?? null,
    },
  }
}

export function requireAuthedContext(ctx: RequestContext): AuthedContext {
  if (!ctx.user) {
    throw unauthorized()
  }
  return {
    ...ctx,
    user: ctx.user,
  }
}

export function requireAdminContext(ctx: RequestContext): AuthedContext {
  const authed = requireAuthedContext(ctx)
  if (authed.user.role !== 'admin') {
    throw forbidden('Only admins can perform this action')
  }
  return authed
}

export function assertWritable(): void {
  const err = getReadOnlyModeError(serverConfig)
  if (err !== null && err.length > 0) {
    throw forbidden(err)
  }
}
