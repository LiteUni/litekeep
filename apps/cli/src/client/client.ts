import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { normalizeServerAddr } from '../config/config.ts'

type LitekeepClient = ReturnType<typeof createLitekeepClient>

export interface CliConnection {
  serverAddr: string
  apiKey: string
  api: LitekeepClient
  fetch: typeof globalThis.fetch
}

export interface CreateConnectionOptions {
  serverAddr: string
  apiKey: string
  fetch?: typeof globalThis.fetch
}

export function createConnection(opts: CreateConnectionOptions): CliConnection {
  const serverAddr = normalizeServerAddr(opts.serverAddr)
  const fetchFn = opts.fetch ?? globalThis.fetch
  const api = createLitekeepClient({
    baseUrl: `${serverAddr}/api/v1`,
    headers: {
      authorization: `Bearer ${opts.apiKey}`,
    },
    fetch: fetchFn,
  })
  return {
    serverAddr,
    apiKey: opts.apiKey,
    api,
    fetch: fetchFn,
  }
}

export function extractErrorMessage(error: unknown, response?: Response): string {
  if (typeof error === 'string' && error.length > 0) {
    return error
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as { message?: unknown; error?: unknown }
    if (typeof record.message === 'string' && record.message.length > 0) {
      return record.message
    }
    if (typeof record.error === 'string' && record.error.length > 0) {
      return record.error
    }
  }
  if (response !== undefined) {
    const status = `HTTP ${response.status} ${response.statusText}`.trim()
    return status
  }
  return 'Request failed'
}

export async function readResponseError(response: Response): Promise<string> {
  let detail: string | undefined

  try {
    const body = await response.text()
    if (body.length > 0) {
      try {
        const parsed = JSON.parse(body) as { error?: unknown; message?: unknown }
        const message = parsed.message ?? parsed.error
        detail = typeof message === 'string' && message.length > 0 ? message : body
      } catch {
        detail = body
      }
    }
  } catch {
    // Keep HTTP status fallback when response text cannot be read
  }

  const status = `HTTP ${response.status} ${response.statusText}`.trim()
  return detail !== undefined ? `${status}: ${detail}` : status
}

export function requireData<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (!result.response.ok || result.data === undefined) {
    throw new Error(extractErrorMessage(result.error, result.response))
  }
  return result.data
}

export function ensureOk(result: { error?: unknown; response: Response }): void {
  if (!result.response.ok) {
    throw new Error(extractErrorMessage(result.error, result.response))
  }
}

export function getAssetUrl(serverAddr: string, assetId: string): string {
  return `${normalizeServerAddr(serverAddr)}/api/v1/assets/${encodeURIComponent(assetId)}`
}

export interface UploadedAsset {
  assetId: string
  contentType: string | null
  size: number | null
  fileName: string | null
}

export async function uploadAsset(
  conn: CliConnection,
  fileBytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  contentType?: string,
): Promise<UploadedAsset> {
  const formData = new FormData()
  const blob = contentType !== undefined ? new Blob([fileBytes], { type: contentType }) : new Blob([fileBytes])
  formData.append('file', blob, fileName)

  const response = await conn.fetch(`${conn.serverAddr}/api/v1/assets`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${conn.apiKey}`,
    },
    body: formData,
  })
  if (!response.ok) {
    throw new Error(await readResponseError(response))
  }
  return (await response.json()) as UploadedAsset
}

export async function downloadAsset(conn: CliConnection, assetId: string): Promise<Response> {
  const response = await conn.fetch(getAssetUrl(conn.serverAddr, assetId), {
    headers: {
      authorization: `Bearer ${conn.apiKey}`,
    },
  })
  if (!response.ok) {
    throw new Error(await readResponseError(response))
  }
  return response
}

export async function importSingleFile(
  conn: CliConnection,
  params: {
    fileBytes: Uint8Array<ArrayBuffer>
    fileName: string
    url: string
    ifExists: string
  },
): Promise<unknown> {
  const formData = new FormData()
  formData.append('url', params.url)
  formData.append('file', new Blob([params.fileBytes], { type: 'text/html' }), params.fileName)

  const endpoint = new URL(`${conn.serverAddr}/api/v1/bookmarks/singlefile`)
  endpoint.searchParams.set('ifexists', params.ifExists)

  const response = await conn.fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${conn.apiKey}`,
    },
    body: formData,
  })
  if (!response.ok) {
    throw new Error(await readResponseError(response))
  }
  return response.json()
}

export async function paginateCursor<T>(opts: {
  initialCursor?: string
  all: boolean
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>
}): Promise<{ items: T[]; nextCursor: string | undefined }> {
  const first = await opts.fetchPage(opts.initialCursor)
  const items = [...first.items]
  let nextCursor = first.nextCursor

  if (opts.all) {
    while (nextCursor !== null) {
      const page = await opts.fetchPage(nextCursor)
      items.push(...page.items)
      nextCursor = page.nextCursor
    }
  }

  return {
    items,
    nextCursor: !opts.all && nextCursor !== null ? nextCursor : undefined,
  }
}
