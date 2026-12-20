import type { createAuth } from '../auth/better-auth'
import type { AuthedContext, RequestContext } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { Context } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { authenticateApiKey, createRequestContext } from '@liteuni/litekeep-core'
import serverConfig from '@liteuni/litekeep-shared/config'
import { createMiddleware } from 'hono/factory'
import { getClientIp } from './client-ip'

export interface ServerVariables {
  ctx: RequestContext
}

export interface AuthedVariables {
  ctx: AuthedContext
}

function getRemoteAddress(c: Context): string | null | undefined {
  const env = c.env as { incoming?: object; server?: { incoming?: object } } | undefined
  if (env?.incoming === undefined && env?.server?.incoming === undefined) {
    return undefined
  }
  return getConnInfo(c).remote.address
}

/** Resolves Bearer API key or Better Auth session into a Core RequestContext */
export function createContextMiddleware(db: DB, auth: ReturnType<typeof createAuth>) {
  return createMiddleware<{ Variables: ServerVariables }>(async (c, next) => {
    const ip = getClientIp(c.req.raw.headers, undefined, getRemoteAddress(c))
    const authorization = c.req.header('Authorization')

    if (authorization?.startsWith('Bearer ')) {
      const token = authorization.slice('Bearer '.length).trim()
      if (token.length > 0) {
        try {
          const authResult = await authenticateApiKey(token, db)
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
      if (!serverConfig.degradedMode) {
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
          ip,
        }),
      )
    } else {
      c.set('ctx', createRequestContext({ db, ip }))
    }

    await next()
  })
}
