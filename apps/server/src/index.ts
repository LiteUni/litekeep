import process from 'node:process'
import { serve } from '@hono/node-server'
import {
  initEventLogger,
  initTracing,
  loadAllPlugins,
  prepareQueue,
  shutdownEventLogger,
  shutdownTracing,
} from '@liteuni/litekeep-core'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { createApp } from './app'

async function startServer() {
  await loadAllPlugins()
  await initTracing('server')
  await initEventLogger('server')
  await prepareQueue()

  const app = createApp()
  const hostname =
    process.env.HOSTNAME !== undefined && process.env.HOSTNAME.length > 0 ? process.env.HOSTNAME : '0.0.0.0'

  const server = serve(
    {
      fetch: app.fetch,
      port: serverConfig.port,
      hostname,
    },
    info => {
      logger.info(`LiteKeep server listening on http://${info.address}:${info.port}`)
    },
  )

  let shuttingDown = false
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return
    }
    shuttingDown = true
    logger.info(`Received ${signal}, shutting down LiteKeep server`)
    await new Promise<void>(resolve => {
      server.close(() => resolve())
    })
    await Promise.allSettled([shutdownEventLogger(), shutdownTracing()])
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}

void startServer().catch(error => {
  logger.error('Failed to start LiteKeep server:', error)
  process.exit(1)
})
