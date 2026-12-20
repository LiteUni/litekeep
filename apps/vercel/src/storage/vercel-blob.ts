import type {
  R2BucketBinding,
  R2GetOptionsBinding,
  R2HttpMetadataBinding,
  R2ListOptionsBinding,
  R2ObjectBinding,
  R2ObjectBodyBinding,
  R2ObjectsBinding,
  R2PutOptionsBinding,
  R2RangeBinding,
} from '@liteuni/litekeep-shared/config'
import { BlobNotFoundError, del, get, head, list, put } from '@vercel/blob'

const metadataPrefix = '__blob_metadata__/'
const textEncoder = new TextEncoder()

type PutBody = Parameters<typeof put>[1]

export interface VercelBlobClientLike {
  put: typeof put
  get: typeof get
  head: typeof head
  del: typeof del
  list: (options?: {
    token?: string
    oidcToken?: string
    storeId?: string
    prefix?: string
    cursor?: string
    limit?: number
  }) => Promise<{
    blobs: { pathname: string; size: number; uploadedAt: Date; etag: string }[]
    hasMore: boolean
    cursor?: string
  }>
}

export interface CreateVercelBlobBucketOptions {
  token?: string
  oidcToken?: string
  storeId?: string
  access?: 'private' | 'public'
  client?: VercelBlobClientLike
}

type VercelPutValue = ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null

function metadataKeyFor(key: string): string {
  return `${metadataPrefix}${key}.json`
}

function formatRangeHeader(range: R2RangeBinding | Headers): string | undefined {
  if (range instanceof Headers) {
    return range.get('range') ?? undefined
  }
  if (range.suffix !== undefined) {
    return `bytes=-${range.suffix}`
  }
  const offset = range.offset ?? 0
  if (range.length !== undefined) {
    return `bytes=${offset}-${offset + range.length - 1}`
  }
  if (range.offset !== undefined) {
    return `bytes=${offset}-`
  }
  return undefined
}

function parseByteSlice(rangeHeader: string, totalSize: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (match[1] === '' && match[2] === '') || totalSize <= 0) {
    return null
  }
  if (match[1] === '') {
    const suffixLength = Number.parseInt(match[2], 10)
    if (suffixLength <= 0) {
      return null
    }
    return { start: Math.max(0, totalSize - suffixLength), end: totalSize }
  }
  const start = Number.parseInt(match[1], 10)
  const rawEnd = match[2] !== '' ? Number.parseInt(match[2], 10) : totalSize - 1
  if (start >= totalSize || start > rawEnd) {
    return null
  }
  return { start, end: Math.min(rawEnd + 1, totalSize) }
}

function parseContentRangeTotal(headers: { get: (name: string) => string | null }): number | null {
  const contentRange = headers.get('content-range')
  if (contentRange === null) {
    return null
  }
  const match = /\/(\d+)$/.exec(contentRange)
  return match ? Number(match[1]) : null
}

function extractHttpMetadata(httpMetadata?: R2HttpMetadataBinding | Headers): R2HttpMetadataBinding | undefined {
  if (!httpMetadata) {
    return undefined
  }
  const contentType =
    httpMetadata instanceof Headers ? (httpMetadata.get('content-type') ?? undefined) : httpMetadata.contentType
  const contentDisposition =
    httpMetadata instanceof Headers
      ? (httpMetadata.get('content-disposition') ?? undefined)
      : httpMetadata.contentDisposition
  const cacheControl =
    httpMetadata instanceof Headers ? (httpMetadata.get('cache-control') ?? undefined) : httpMetadata.cacheControl
  if (contentType === undefined && contentDisposition === undefined && cacheControl === undefined) {
    return undefined
  }
  return {
    ...(contentType !== undefined ? { contentType } : {}),
    ...(contentDisposition !== undefined ? { contentDisposition } : {}),
    ...(cacheControl !== undefined ? { cacheControl } : {}),
  }
}

function toPutBody(value: VercelPutValue): { body: PutBody; size: number } {
  if (value === null) {
    return { body: new ArrayBuffer(0), size: 0 }
  }
  if (typeof value === 'string') {
    return { body: value, size: textEncoder.encode(value).byteLength }
  }
  if (value instanceof Blob) {
    return { body: value, size: value.size }
  }
  if (value instanceof ArrayBuffer) {
    return { body: value, size: value.byteLength }
  }
  if (ArrayBuffer.isView(value)) {
    const copy = new Uint8Array(value.byteLength)
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
    return { body: copy.buffer, size: copy.byteLength }
  }
  return { body: value, size: 0 }
}

function isBlobNotFound(error: unknown): boolean {
  if (error instanceof BlobNotFoundError) {
    return true
  }
  if (error instanceof Error && error.name === 'BlobNotFoundError') {
    return true
  }
  return false
}

function toReadableStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

export function createVercelBlobBucket(options: CreateVercelBlobBucketOptions = {}): R2BucketBinding {
  const client: VercelBlobClientLike = options.client ?? { put, get, head, del, list }
  const access = options.access ?? 'private'
  const authOptions = {
    ...(options.token !== undefined ? { token: options.token } : {}),
    ...(options.oidcToken !== undefined ? { oidcToken: options.oidcToken } : {}),
    ...(options.storeId !== undefined ? { storeId: options.storeId } : {}),
  }

  async function readSidecarMetadata(key: string): Promise<Record<string, string> | undefined> {
    const sidecar = await client.get(metadataKeyFor(key), { ...authOptions, access }).catch(error => {
      if (isBlobNotFound(error)) {
        return null
      }
      throw error
    })
    if (sidecar?.statusCode !== 200) {
      return undefined
    }
    const parsed: unknown = await new Response(sidecar.stream).json()
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return undefined
    }
    const customMetadata: Record<string, string> = {}
    for (const [entryKey, entryValue] of Object.entries(parsed)) {
      if (typeof entryValue === 'string') {
        customMetadata[entryKey] = entryValue
      }
    }
    return Object.keys(customMetadata).length > 0 ? customMetadata : undefined
  }

  return {
    providerName: 'Vercel Blob',

    async head(key: string): Promise<R2ObjectBinding | null> {
      let info: Awaited<ReturnType<typeof head>>
      try {
        info = await client.head(key, authOptions)
      } catch (error) {
        if (isBlobNotFound(error)) {
          return null
        }
        throw error
      }
      const customMetadata = await readSidecarMetadata(key)
      return {
        key,
        size: info.size,
        etag: info.etag,
        uploaded: info.uploadedAt,
        httpMetadata: {
          contentType: info.contentType,
          contentDisposition: info.contentDisposition,
          cacheControl: info.cacheControl,
        },
        ...(customMetadata !== undefined ? { customMetadata } : {}),
      }
    },

    async get(key: string, getOptions?: R2GetOptionsBinding): Promise<R2ObjectBodyBinding | null> {
      const rangeHeader = getOptions?.range !== undefined ? formatRangeHeader(getOptions.range) : undefined
      const result = await client.get(key, {
        ...authOptions,
        access,
        ...(rangeHeader !== undefined ? { headers: { Range: rangeHeader } } : {}),
      })
      if (result?.statusCode !== 200) {
        return null
      }

      const customMetadata = await readSidecarMetadata(key)
      const contentRangeTotal = parseContentRangeTotal(result.headers)
      const baseObject: R2ObjectBinding = {
        key,
        size: contentRangeTotal ?? result.blob.size,
        etag: result.blob.etag,
        uploaded: result.blob.uploadedAt,
        httpMetadata: {
          contentType: result.blob.contentType,
          contentDisposition: result.blob.contentDisposition,
          cacheControl: result.blob.cacheControl,
        },
        ...(customMetadata !== undefined ? { customMetadata } : {}),
      }

      // Slice locally if the upstream blob store ignores Range and returns the entire object
      if (rangeHeader !== undefined && contentRangeTotal === null) {
        const fullBytes = new Uint8Array(await new Response(result.stream).arrayBuffer())
        const slice = parseByteSlice(rangeHeader, fullBytes.byteLength)
        const payload = slice !== null ? fullBytes.slice(slice.start, slice.end) : fullBytes
        return {
          ...baseObject,
          size: fullBytes.byteLength,
          body: toReadableStream(payload),
          async arrayBuffer() {
            return payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
          },
          async text() {
            return new TextDecoder().decode(payload)
          },
        }
      }

      const response = new Response(result.stream)
      return {
        ...baseObject,
        body: response.body ?? toReadableStream(new Uint8Array(0)),
        async arrayBuffer() {
          return response.arrayBuffer()
        },
        async text() {
          return response.text()
        },
      }
    },

    async put(key: string, value: VercelPutValue, putOptions?: R2PutOptionsBinding): Promise<R2ObjectBinding> {
      const { body, size } = toPutBody(value)
      const contentType = extractHttpMetadata(putOptions?.httpMetadata)?.contentType
      const result = await client.put(key, body, {
        ...authOptions,
        access,
        allowOverwrite: true,
        addRandomSuffix: false,
        ...(contentType !== undefined ? { contentType } : {}),
      })

      const customMetadata = putOptions?.customMetadata
      // Skip sidecar writes when empty to conserve Hobby advanced operations
      if (customMetadata !== undefined && Object.keys(customMetadata).length > 0) {
        await client.put(metadataKeyFor(key), JSON.stringify(customMetadata), {
          ...authOptions,
          access,
          allowOverwrite: true,
          addRandomSuffix: false,
          contentType: 'application/json',
        })
      }

      const httpMetadata = extractHttpMetadata(putOptions?.httpMetadata) ?? {
        contentType: result.contentType,
        contentDisposition: result.contentDisposition,
      }
      return {
        key,
        size,
        etag: result.etag,
        uploaded: new Date(),
        httpMetadata,
        ...(customMetadata !== undefined ? { customMetadata } : {}),
      }
    },

    async delete(keys: string | string[]): Promise<void> {
      const keyList = Array.isArray(keys) ? keys : [keys]
      if (keyList.length === 0) {
        return
      }
      const targets = keyList.flatMap(key => [key, metadataKeyFor(key)])
      await client.del(targets, authOptions)
    },

    async list(listOptions?: R2ListOptionsBinding): Promise<R2ObjectsBinding> {
      const result = await client.list({
        ...authOptions,
        ...(listOptions?.prefix !== undefined ? { prefix: listOptions.prefix } : {}),
        ...(listOptions?.cursor !== undefined ? { cursor: listOptions.cursor } : {}),
        ...(listOptions?.limit !== undefined ? { limit: listOptions.limit } : {}),
      })
      const objects = result.blobs
        .filter(blob => !blob.pathname.startsWith(metadataPrefix))
        .map(blob => ({
          key: blob.pathname,
          size: blob.size,
          etag: blob.etag,
          uploaded: blob.uploadedAt,
        }))
      return {
        objects,
        truncated: result.hasMore,
        ...(result.cursor !== undefined ? { cursor: result.cursor } : {}),
      }
    },
  }
}
