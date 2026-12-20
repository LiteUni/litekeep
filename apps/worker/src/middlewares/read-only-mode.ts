import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'

export const rejectMutationInReadOnlyMode = createMiddleware<{ Bindings: LitekeepEnv }>(async (c, next) => {
  const message = getReadOnlyModeError(getServerConfig(c.env))
  if (message !== null) {
    throw new HTTPException(403, { message })
  }
  return next()
})
