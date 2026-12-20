import type { CreateAppOptions } from '@liteuni/litekeep-worker'
import type { ExecutionContext } from 'hono'
import { handle } from '@hono/vercel'
import { initEventLogger } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { createApp } from '@liteuni/litekeep-worker'
import { waitUntil } from '@vercel/functions'
import { Hono } from 'hono'
import { resolveVercelEnv } from './env/resolve-env'

export function createVercelApp(options: CreateAppOptions = {}) {
  const innerApp = createApp(options)
  const outerApp = new Hono()

  outerApp.all('*', async c => {
    const env = resolveVercelEnv()
    logger.setLevel(getServerConfig(env).logLevel)
    await initEventLogger('worker', env)
    const executionContext: ExecutionContext = {
      waitUntil,
      passThroughOnException: () => undefined,
      props: {},
    }
    return innerApp.fetch(c.req.raw, env, executionContext)
  })

  return outerApp
}

const handler = handle(createVercelApp())

export default handler
