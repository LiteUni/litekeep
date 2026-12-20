import type { createAuth } from '../auth/better-auth'
import type { AuthedContext, RequestContext } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { authenticateApiKey, createRequestContext } from '@liteuni/litekeep-core'
import { createDb } from '@liteuni/litekeep-db'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { createMiddleware } from 'hono/factory'
import { createAuth as defaultCreateAuth } from '../auth/better-auth'
import { buildTrustedProxies, getClientIp } from './client-ip'

export interface ServerVariables {
  ctx: RequestContext
}

export interface AuthedVariables {
  ctx: AuthedContext
}

export interface ContextMiddlewareOptions {
  createDb?: (env: LitekeepEnv) => DB
  createAuth?: (env: LitekeepEnv, db: DB) => ReturnType<typeof createAuth>
}

/** Resolves per-request D1, Better Auth, and Bearer API key into a Core RequestContext */
export function createContextMiddleware(options: ContextMiddlewareOptions = {}) {
  const resolveDb = options.createDb ?? (env => createDb(env.DB as D1Database))
  const resolveAuth = options.createAuth ?? defaultCreateAuth

  return createMiddleware<{ Bindings: LitekeepEnv; Variables: ServerVariables }>(async (c, next) => {
    const env = c.env
    const config = getServerConfig(env)
    const db = resolveDb(env)
    const auth = resolveAuth(env, db)
    const ip = getClientIp(c.req.raw.headers, buildTrustedProxies(config.trustedProxies))
    const authorization = c.req.header('Authorization')

    if (authorization?.startsWith('Bearer ')) {
      const token = authorization.slice('Bearer '.length).trim()
      if (token.length > 0) {
        try {
          const authResult = await authenticateApiKey(token, db, env)
          c.set(
            'ctx',
            createRequestContext({
              user: authResult.user,
              auth: {
                type: 'apiKey',
                keyId: authResult.apiKey.keyId,
                scopes: authResult.apiKey.scopes,
              },
              db,
              env,
              ip,
            }),
          )
          await next()
          return
        } catch {
          // Invalid bearer tokens fall through to session auth or remain unauthenticated
        }
      }
    }

    let session: Awaited<ReturnType<typeof auth.api.getSession>> = null
    try {
      session = await auth.api.getSession({
        headers: c.req.raw.headers,
        query: { disableRefresh: true },
      })
    } catch (error) {
      if (!config.readOnlyMode) {
        throw error
      }
    }

    if (session?.user) {
      c.set(
        'ctx',
        createRequestContext({
          user: {
            id: session.user.id,
            name: session.user.name,
            email: session.user.email,
            role: session.user.role === 'admin' ? 'admin' : 'user',
          },
          auth: { type: 'session' },
          db,
          env,
          ip,
        }),
      )
    } else {
      c.set('ctx', createRequestContext({ db, env, ip }))
    }

    await next()
  })
}
