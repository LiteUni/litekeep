import type { ServerVariables } from '../middlewares/context'
import type { RouteConfig } from '@hono/zod-openapi'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { Context, Env } from 'hono'
import type { ZodType } from 'zod'
import { $, OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { adminAuthMiddleware, authMiddleware } from '../middlewares/auth'
import { parseOptionalJsonBody } from '../utils/json-body'

export interface WorkerHonoEnv {
  Bindings: LitekeepEnv
  Variables: ServerVariables
}

/** Backfills .openapi onto Zod v4 subclass prototypes when schemas were initialized before @hono/zod-openapi */
export function ensureZodOpenApi() {
  const openApiMethod: unknown = Reflect.get(z.ZodType.prototype, 'openapi')
  if (typeof openApiMethod !== 'function') {
    return
  }
  for (const entry of Object.values(z)) {
    if (typeof entry !== 'function') {
      continue
    }
    const proto: unknown = Reflect.get(entry, 'prototype')
    if (typeof proto === 'object' && proto !== null && !('openapi' in proto)) {
      Object.defineProperty(proto, 'openapi', {
        value: openApiMethod,
        writable: true,
        configurable: true,
      })
    }
  }
}

ensureZodOpenApi()

export const bearerSecurity = [{ bearerAuth: [] }]

/** Builds an OpenAPIHono router wired with shared 400 validation formatting */
export function createOpenApiSubApp() {
  return new OpenAPIHono<WorkerHonoEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const message = result.error.issues[0]?.message ?? 'Invalid request'
        return c.json(
          {
            code: 'BAD_REQUEST',
            message,
            error: message,
            issues: result.error.issues,
          },
          400,
        )
      }
    },
  })
}

/** Builds an authenticated OpenAPIHono router with AuthedContext populated */
export function createAuthedOpenApiSubApp() {
  return $(createOpenApiSubApp().use(authMiddleware))
}

/** Builds an admin-authenticated OpenAPIHono router with AuthedContext populated */
export function createAdminOpenApiSubApp() {
  return $(createOpenApiSubApp().use(adminAuthMiddleware))
}

/** Registers an OpenAPI route whose optional JSON body accepts empty payloads even with a JSON Content-Type header */
export function registerOptionalJsonRoute<E extends { Variables: ServerVariables } & Env, S extends ZodType>(
  app: OpenAPIHono<E>,
  route: RouteConfig,
  bodySchema: S,
  handler: (c: Context<E>, body: z.output<S>) => Promise<Response> | Response,
) {
  app.openAPIRegistry.registerPath(route)
  const runtimeRoute = createRoute({
    method: route.method,
    path: route.path,
    hide: true,
    middleware: route.middleware,
    request: route.request
      ? {
          params: route.request.params,
          query: route.request.query,
          headers: route.request.headers,
          cookies: route.request.cookies,
        }
      : undefined,
    responses: {
      200: { description: 'OK' },
      204: { description: 'No Content' },
    },
  })
  app.openapi(runtimeRoute, async c => {
    const body = await parseOptionalJsonBody(c, bodySchema)
    return handler(c, body)
  })
}
