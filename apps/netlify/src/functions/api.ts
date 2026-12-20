import type { CreateAppOptions } from '@liteuni/litekeep-worker'
import type { Config, Context } from '@netlify/functions'
import type { ExecutionContext } from 'hono'
import * as process from 'node:process'
import { handle } from '@hono/netlify'
import { initEventLogger } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { createApp } from '@liteuni/litekeep-worker'
import { Hono } from 'hono'
import { resolveNetlifyEnv } from '../env/resolve-env'

export function createNetlifyApiHandler(options: CreateAppOptions = {}) {
  const innerApp = createApp(options)
  const outerApp = new Hono<{ Bindings: { context?: Context } }>()

  outerApp.all('*', async c => {
    const netlifyContext = c.env?.context
    const env = resolveNetlifyEnv(process.env, netlifyContext)
    logger.setLevel(getServerConfig(env).logLevel)
    await initEventLogger('worker', env)
    const executionContext: ExecutionContext = {
      waitUntil:
        typeof netlifyContext?.waitUntil === 'function'
          ? (promise: Promise<unknown>) => netlifyContext.waitUntil(promise)
          : () => undefined,
      passThroughOnException: () => undefined,
      props: {},
    }
    return innerApp.fetch(c.req.raw, env, executionContext)
  })

  return handle(outerApp)
}

export const config: Config = {
  path: ['/api', '/api/*', '/.well-known/*'],
}

export default createNetlifyApiHandler()
