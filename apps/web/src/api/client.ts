import { createLitekeepClient } from '@liteuni/litekeep-sdk'

export type QueryParams = Record<string, string | number | boolean | null | undefined>

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  query?: QueryParams
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
}

export interface ApiUploadOptions {
  method?: 'POST' | 'PUT'
  query?: QueryParams
  signal?: AbortSignal
  onProgress?: (percent: number) => void
}

export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: unknown

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

type UnauthorizedListener = (error: ApiError) => void
type RequestErrorListener = (error: ApiError, path: string, method: string) => void

const unauthorizedListeners = new Set<UnauthorizedListener>()
const requestErrorListeners = new Set<RequestErrorListener>()

export function onApiUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener)
  return () => unauthorizedListeners.delete(listener)
}

export function onApiError(listener: RequestErrorListener): () => void {
  requestErrorListeners.add(listener)
  return () => requestErrorListeners.delete(listener)
}

export function buildApiUrl(path: string, query?: QueryParams): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!query) {
    return normalizedPath
  }
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  return qs.length > 0 ? `${normalizedPath}?${qs}` : normalizedPath
}

function parseErrorPayload(rawText: string, status: number, fallbackStatusText: string): ApiError {
  if (rawText.length === 0) {
    return new ApiError(fallbackStatusText || `Request failed (${status})`, status)
  }
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as { message?: unknown; error?: unknown; code?: unknown }
      const message =
        typeof obj.message === 'string' && obj.message.length > 0
          ? obj.message
          : typeof obj.error === 'string' && obj.error.length > 0
            ? obj.error
            : rawText
      const code = typeof obj.code === 'string' ? obj.code : undefined
      return new ApiError(message, status, code, parsed)
    }
  } catch {
    // Non-JSON text error responses from Hono HTTPException use raw body text
  }
  return new ApiError(rawText, status)
}

export function notifyErrorListeners(error: ApiError, path: string, method: string): void {
  if (error.status === 401) {
    for (const listener of unauthorizedListeners) {
      listener(error)
    }
  }
  for (const listener of requestErrorListeners) {
    listener(error, path, method)
  }
}

const apiOrigin =
  typeof window !== 'undefined' && window.location.origin !== 'null' ? window.location.origin : 'http://localhost'

async function sdkFetch(request: Request): Promise<Response> {
  const url = new URL(request.url, apiOrigin)
  const pathWithQuery = `${url.pathname}${url.search}`
  const headers: Record<string, string> = {}
  request.headers.forEach((value, key) => {
    if (!(request.method === 'GET' || request.method === 'HEAD') || key !== 'content-type') {
      headers[key] = value
    }
  })

  let body: BodyInit | undefined
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const rawBody = await request.text()
    if (rawBody.length > 0) {
      body = rawBody
    }
  }

  return globalThis.fetch(pathWithQuery, {
    method: request.method,
    headers,
    body,
    credentials: request.credentials,
    signal: request.signal,
  })
}

export const sdkClient = createLitekeepClient({
  baseUrl: `${apiOrigin}/api/v1`,
  credentials: 'include',
  fetch: sdkFetch,
})

sdkClient.use({
  async onResponse({ request, response }) {
    if (response.ok) {
      return
    }
    const rawText = await response
      .clone()
      .text()
      .catch(() => '')
    const apiError = parseErrorPayload(rawText, response.status, response.statusText)
    const url = new URL(request.url, apiOrigin)
    notifyErrorListeners(apiError, `${url.pathname}${url.search}`, request.method)
    throw apiError
  },
})

export async function sdkData<T>(call: Promise<{ data?: unknown; response: Response }>): Promise<T> {
  const result = await call
  return result.data as T
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const url = buildApiUrl(path, options.query)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  }

  let body: BodyInit | undefined
  if (options.body !== undefined) {
    if (options.body instanceof FormData || options.body instanceof Blob || typeof options.body === 'string') {
      body = options.body
    } else {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.body)
    }
  }

  const response = await fetch(url, {
    method,
    headers,
    body,
    credentials: 'include',
    signal: options.signal,
  })

  if (!response.ok) {
    const rawText = await response.text().catch(() => '')
    const apiError = parseErrorPayload(rawText, response.status, response.statusText)
    notifyErrorListeners(apiError, path, method)
    throw apiError
  }

  if (response.status === 204 || response.status === 205) {
    return undefined as T
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    return (await response.json()) as T
  }

  const text = await response.text()
  if (text.length === 0) {
    return undefined as T
  }
  try {
    return JSON.parse(text) as T
  } catch {
    return text as T
  }
}

async function uploadWithProgress<T>(
  url: string,
  method: 'POST' | 'PUT',
  formData: FormData,
  options: ApiUploadOptions,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.withCredentials = true
    xhr.setRequestHeader('Accept', 'application/json')

    const signal = options.signal
    function handleAbort(): void {
      xhr.abort()
    }
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'))
        return
      }
      signal.addEventListener('abort', handleAbort, { once: true })
    }

    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onload = () => {
      signal?.removeEventListener('abort', handleAbort)
      if (xhr.status >= 200 && xhr.status < 300) {
        if (xhr.responseText.length === 0) {
          resolve(undefined as T)
          return
        }
        try {
          resolve(JSON.parse(xhr.responseText) as T)
        } catch {
          resolve(xhr.responseText as T)
        }
        return
      }
      const err = parseErrorPayload(xhr.responseText, xhr.status, xhr.statusText)
      notifyErrorListeners(err, url, method)
      reject(err)
    }

    xhr.onerror = () => {
      signal?.removeEventListener('abort', handleAbort)
      const err = new ApiError('Network upload error', 0)
      notifyErrorListeners(err, url, method)
      reject(err)
    }

    xhr.onabort = () => {
      signal?.removeEventListener('abort', handleAbort)
      reject(new DOMException('Aborted', 'AbortError'))
    }

    xhr.send(formData)
  })
}

export async function apiUpload<T>(path: string, formData: FormData, options: ApiUploadOptions = {}): Promise<T> {
  const method = options.method ?? 'POST'
  const url = buildApiUrl(path, options.query)
  if (options.onProgress) {
    return uploadWithProgress<T>(url, method, formData, options)
  }
  return apiRequest<T>(url, {
    method,
    body: formData,
    signal: options.signal,
  })
}
