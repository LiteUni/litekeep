import serverConfig from '@liteuni/litekeep-shared/config'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'

export const rejectMutationInReadOnlyMode = createMiddleware(async (_c, next) => {
  const message = getReadOnlyModeError(serverConfig)
  if (message !== null) {
    throw new HTTPException(403, { message })
  }
  return next()
})
