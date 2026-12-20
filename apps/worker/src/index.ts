import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { initEventLogger } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { createApp } from './app'
import { handleQueueBatch } from './jobs/queue-handler'
import { handleScheduled } from './jobs/scheduled-handler'

const app = createApp()

const handler: ExportedHandler<LitekeepEnv> = {
  async fetch(request, env, ctx) {
    logger.setLevel(getServerConfig(env).logLevel)
    await initEventLogger('worker', env)
    return app.fetch(request, env, ctx)
  },
  async queue(batch, env) {
    await handleQueueBatch(batch, env)
  },
  async scheduled(controller, env) {
    await handleScheduled(controller, env)
  },
}

export { createApiV1App, createApp, getOpenApiDocument } from './app'
export default handler
