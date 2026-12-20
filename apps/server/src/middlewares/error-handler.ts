import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { isAppError } from '@liteuni/litekeep-core'
import logger from '@liteuni/litekeep-shared/logger'
import { HTTPException } from 'hono/http-exception'

function httpCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST'
    case 401:
      return 'UNAUTHORIZED'
    case 403:
      return 'FORBIDDEN'
    case 404:
      return 'NOT_FOUND'
    case 409:
      return 'CONFLICT'
    case 413:
      return 'PAYLOAD_TOO_LARGE'
    case 422:
      return 'UNPROCESSABLE_ENTITY'
    case 429:
      return 'TOO_MANY_REQUESTS'
    default:
      return status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'HTTP_ERROR'
  }
}

/** Handles AppError, HTTPException, and unexpected server errors uniformly */
export function handleAppError(error: Error, c: Context): Response {
  if (error instanceof HTTPException) {
    if (error.res) {
      return error.res
    }
    const status = error.status
    const message = error.message || 'Request failed'
    return c.json(
      {
        code: httpCodeForStatus(error.status),
        error: message,
        message,
      },
      status,
    )
  }

  if (isAppError(error)) {
    if (error.status >= 500) {
      logger.error('Application error:', error)
    }
    return c.json(
      {
        code: error.code,
        error: error.message,
        message: error.message,
      },
      error.status as ContentfulStatusCode,
    )
  }

  logger.error('Unhandled error in server:', error)
  return c.json(
    {
      code: 'INTERNAL_SERVER_ERROR',
      error: 'Internal server error',
      message: 'Internal server error',
    },
    500,
  )
}
