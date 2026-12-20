import type { ContextMiddlewareOptions } from './middlewares/context'
import type { WorkerHonoEnv } from './openapi/hono'
import { createDb } from '@liteuni/litekeep-db'
import logger from '@liteuni/litekeep-shared/logger'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger as loggerMiddleware } from 'hono/logger'
import { poweredBy } from 'hono/powered-by'
import { createAuth as defaultCreateAuth, getOAuthProviders } from './auth/better-auth'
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
import { internalCronRoute } from './routes/internal-cron'
import { internalQueueRoute } from './routes/internal-queue'
import { invitesRoute } from './routes/invites'
import { listsRoute } from './routes/lists'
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

export interface CreateAppOptions extends ContextMiddlewareOptions {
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

/** Builds the LiteKeep Hono app with per-request D1/auth, REST API v1, public routes, and ASSETS fallback */
export function createApp(options: CreateAppOptions = {}) {
  const resolveDb = options.createDb ?? (env => createDb(env))
  const resolveAuth = options.createAuth ?? defaultCreateAuth

  const app = new Hono<WorkerHonoEnv>()

  app.onError(handleAppError)
  app.notFound(async c => {
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
      return c.json({ code: 'NOT_FOUND', error: 'Not found', message: 'Not found' }, 404)
    }
    if (c.env?.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw)
    }
    return c.text('404 Not Found', 404)
  })

  if (options.enableLogging === true) {
    app.use(
      loggerMiddleware((str: string) => {
        logger.info(str)
      }),
    )
  }

  app.use(poweredBy())

  app.use(
    '/api/*',
    cors({
      origin: '*',
      allowHeaders: ['Authorization', 'Content-Type'],
      credentials: true,
    }),
  )

  app.route('/.well-known', wellKnownRoute)

  app.get('/api/auth/providers', c => {
    return c.json({ providers: getOAuthProviders(c.env) }, 200)
  })
  app.all('/api/auth/*', async c => {
    const db = resolveDb(c.env)
    return resolveAuth(c.env, db).handler(c.req.raw)
  })

  app
    .route('/api/health', healthRoute)
    .route('/api/version', versionRoute)
    .route('/api/internal/queue', internalQueueRoute)
    .route('/api/internal/cron', internalCronRoute)

  app.use('/api/*', createContextMiddleware(options))

  const v1 = createApiV1App()

  app.route('/api/public', publicRoute).route('/api/assets', assetsRoute).route('/api/v1', v1)

  return app
}
