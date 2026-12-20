import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { Hono } from 'hono'

export const versionRoute = new Hono<{ Bindings: LitekeepEnv }>().get('/', c => {
  return c.json({
    version: getServerConfig(c.env).serverVersion ?? 'unknown',
  })
})
