import type { ServerVariables } from './middlewares/context'
import type { DB } from '@liteuni/litekeep-db'
import process from 'node:process'
import { httpInstrumentationMiddleware } from '@hono/otel'
import { db as defaultDb } from '@liteuni/litekeep-db'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger as loggerMiddleware } from 'hono/logger'
import { poweredBy } from 'hono/powered-by'
import { routePath } from 'hono/route'
import { createAuth, getDefaultAuth, getOAuthProviders } from './auth/better-auth'
import { createContextMiddleware } from './middlewares/context'
import { handleAppError } from './middlewares/error-handler'
import { openApiDocumentConfig, registerOpenApiSecurity } from './openapi/document'
import { createOpenApiSubApp } from './openapi/hono'
import { registerOpenApiComponents } from './openapi/schemas'
import { adminRoute } from './routes/admin'
import { apiKeysRoute } from './routes/api-keys'
import { assetsRoute } from './routes/assets'
import { backupsRoute } from './routes/backups'
import { bookmarksRoute } from './routes/bookmarks'
import { configRoute } from './routes/config'
import { feedsRoute } from './routes/feeds'
import { healthRoute } from './routes/health'
import { highlightsRoute } from './routes/highlights'
import { importSessionsRoute } from './routes/import-sessions'
import { invitesRoute } from './routes/invites'
import { listsRoute } from './routes/lists'
import { metricsRoute, registerMetrics } from './routes/metrics'
import { problemReportsRoute } from './routes/problem-reports'
import { promptsRoute } from './routes/prompts'
import { publicRoute } from './routes/public'
import { rssRoute } from './routes/rss'
import { rulesRoute } from './routes/rules'
import { tagsRoute } from './routes/tags'
import { usersRoute } from './routes/users'
import { versionRoute } from './routes/version'
import { webhooksRoute } from './routes/webhooks'
import { wellKnownRoute } from './routes/well-known'
import { createSpaStaticMiddleware, resolveWebDistDir } from './static/spa'

export interface CreateAppOptions {
  db?: DB
  auth?: ReturnType<typeof createAuth>
  webDistDir?: string | null
  disableStatic?: boolean
  enableLogging?: boolean
}

/** Builds the standalone /api/v1 OpenAPIHono router before mounting */
export function createApiV1App() {
  const v1 = createOpenApiSubApp()
  registerOpenApiSecurity(v1)
  registerOpenApiComponents(v1.openAPIRegistry)

  return v1
    .route('/config', configRoute)
    .route('/bookmarks', bookmarksRoute)
    .route('/lists', listsRoute)
    .route('/tags', tagsRoute)
    .route('/highlights', highlightsRoute)
    .route('/assets', assetsRoute)
    .route('/feeds', feedsRoute)
    .route('/backups', backupsRoute)
    .route('/users', usersRoute)
    .route('/api-keys', apiKeysRoute)
    .route('/rules', rulesRoute)
    .route('/prompts', promptsRoute)
    .route('/webhooks', webhooksRoute)
    .route('/import-sessions', importSessionsRoute)
    .route('/invites', invitesRoute)
    .route('/admin', adminRoute)
    .route('/problem-reports', problemReportsRoute)
    .route('/rss', rssRoute)
}

/** Generates the OpenAPI 3.0.0 specification directly from the /api/v1 Hono routes */
export function getOpenApiDocument() {
  return createApiV1App().getOpenAPIDocument(openApiDocumentConfig)
}

/** Builds the standalone LiteKeep Hono server with auth, REST API v1, public routes, and SPA static serving */
export function createApp(options: CreateAppOptions = {}) {
  const db = options.db ?? defaultDb
  const auth = options.auth ?? (options.db ? createAuth(options.db) : getDefaultAuth())

  const app = new Hono<{ Variables: ServerVariables }>()

  app.onError(handleAppError)
  app.notFound(c => {
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
      return c.json({ code: 'NOT_FOUND', error: 'Not found', message: 'Not found' }, 404)
    }
    return c.text('404 Not Found', 404)
  })

  if (options.enableLogging ?? process.env.NODE_ENV !== 'test') {
    app.use(
      loggerMiddleware((str: string) => {
        logger.info(str)
      }),
    )
  }

  app.use(poweredBy())

  if (serverConfig.tracing.enabled) {
    app.use(
      '*',
      httpInstrumentationMiddleware({
        serviceName: `${serverConfig.tracing.serviceName}-api`,
        serviceVersion: serverConfig.serverVersion ?? 'unknown',
        // Hono v5 restores the middleware's own pattern after next(); report the matched handler route instead
        getRoute: c => routePath(c, -1),
        spanNameFactory: c => `${c.req.method} ${routePath(c, -1)}`,
      }),
    )
  }

  app.use(
    '/api/*',
    cors({
      origin: '*',
      allowHeaders: ['Authorization', 'Content-Type'],
      credentials: true,
    }),
  )

  if (serverConfig.prometheus.enabled) {
    app.use('/api/*', registerMetrics)
  }

  app.route('/.well-known', wellKnownRoute)

  app.get('/api/auth/providers', c => {
    return c.json({ providers: getOAuthProviders() }, 200)
  })
  app.all('/api/auth/*', async c => auth.handler(c.req.raw))

  app.use('/api/*', createContextMiddleware(db, auth))

  const v1 = createApiV1App()

  app
    .route('/api/health', healthRoute)
    .route('/api/version', versionRoute)
    .route('/api/metrics', metricsRoute)
    .route('/api/public', publicRoute)
    .route('/api/assets', assetsRoute)
    .route('/api/v1', v1)

  if (!options.disableStatic) {
    const webDistDir = options.webDistDir === undefined ? resolveWebDistDir() : options.webDistDir
    if (webDistDir !== null) {
      app.use('*', createSpaStaticMiddleware(webDistDir))
    }
  }

  return app
}
