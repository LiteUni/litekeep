export type AppErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PRECONDITION_FAILED'
  | 'UNPROCESSABLE_ENTITY'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_SERVER_ERROR'

const codeToStatus: Record<AppErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
}

export interface AppErrorOptions {
  status?: number
  cause?: unknown
}

/** Domain error carrying both machine code and HTTP status */
export class AppError extends Error {
  readonly code: AppErrorCode
  readonly status: number

  constructor(code: AppErrorCode, message: string, options?: AppErrorOptions) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'AppError'
    this.code = code
    this.status = options?.status ?? codeToStatus[code]
  }
}

export function badRequest(message: string, cause?: unknown): AppError {
  return new AppError('BAD_REQUEST', message, { cause })
}

export function unauthorized(message = 'UNAUTHORIZED', cause?: unknown): AppError {
  return new AppError('UNAUTHORIZED', message, { cause })
}

export function forbidden(message = 'FORBIDDEN', cause?: unknown): AppError {
  return new AppError('FORBIDDEN', message, { cause })
}

export function notFound(message = 'NOT_FOUND', cause?: unknown): AppError {
  return new AppError('NOT_FOUND', message, { cause })
}

export function conflict(message: string, cause?: unknown): AppError {
  return new AppError('CONFLICT', message, { cause })
}

export function preconditionFailed(message: string, cause?: unknown): AppError {
  return new AppError('PRECONDITION_FAILED', message, { cause })
}

export function unprocessable(message: string, cause?: unknown): AppError {
  return new AppError('UNPROCESSABLE_ENTITY', message, { cause })
}

export function tooManyRequests(message: string, cause?: unknown): AppError {
  return new AppError('TOO_MANY_REQUESTS', message, { cause })
}

export function internalError(message = 'Internal server error', cause?: unknown): AppError {
  return new AppError('INTERNAL_SERVER_ERROR', message, { cause })
}

export function isAppError(error: unknown, code?: AppErrorCode): error is AppError {
  if (!(error instanceof AppError)) {
    return false
  }
  return code === undefined || error.code === code
}
