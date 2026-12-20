import serverConfig from '@liteuni/litekeep-shared/config'
import { Hono } from 'hono'

export const versionRoute = new Hono().get('/', c => {
  return c.json({
    version: serverConfig.serverVersion ?? 'unknown',
  })
})
