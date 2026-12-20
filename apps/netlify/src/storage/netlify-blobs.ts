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
import type { GetWithMetadataOptions, GetWithMetadataResult, ListOptions, SetOptions } from '@netlify/blobs'
import { getStore } from '@netlify/blobs'

export const defaultNetlifyBlobsStoreName = 'litekeep-assets'
const metadataFetchConcurrency = 10
const textEncoder = new TextEncoder()

interface StoredBlobMetadata {
  size?: number
  uploadedAt?: string
  httpMetadata?: R2HttpMetadataBinding
  customMetadata?: Record<string, string>
}

export interface NetlifyBlobStoreLike {
  getMetadata: (key: string) => Promise<{ etag?: string; metadata: Record<string, unknown> } | null>
  getWithMetadata: {
    (
      key: string,
      options: { type: 'arrayBuffer' } & GetWithMetadataOptions,
    ): Promise<({ data: ArrayBuffer } & GetWithMetadataResult) | null>
    (
      key: string,
      options: { type: 'stream' } & GetWithMetadataOptions,
    ): Promise<({ data: ReadableStream } & GetWithMetadataResult) | null>
  }
  set: (key: string, data: ArrayBuffer, options?: SetOptions) => Promise<{ etag?: string; modified: boolean }>
  delete: (key: string) => Promise<void>
  list: (options?: ListOptions & { paginate?: false }) => Promise<{ blobs: { key: string; etag: string }[] }>
}

export interface CreateNetlifyBlobsBucketOptions {
  storeName?: string
  siteID?: string
  token?: string
  store?: NetlifyBlobStoreLike
}

type NetlifyPutValue = ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null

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

function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  return Object.values(value).every(entry => typeof entry === 'string')
}

function parseStoredMetadata(raw: Record<string, unknown> | undefined): StoredBlobMetadata {
  if (raw === undefined) {
    return {}
  }
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : undefined
  const uploadedAt = typeof raw.uploadedAt === 'string' ? raw.uploadedAt : undefined
  const httpMetadata =
    typeof raw.httpMetadata === 'object' && raw.httpMetadata !== null && !Array.isArray(raw.httpMetadata)
      ? extractHttpMetadata(raw.httpMetadata)
      : undefined
  const customMetadata = isStringRecord(raw.customMetadata) ? raw.customMetadata : undefined
  return {
    ...(size !== undefined ? { size } : {}),
    ...(uploadedAt !== undefined ? { uploadedAt } : {}),
    ...(httpMetadata !== undefined ? { httpMetadata } : {}),
    ...(customMetadata !== undefined ? { customMetadata } : {}),
  }
}

function toR2Object(
  key: string,
  etag: string | undefined,
  rawMetadata: Record<string, unknown> | undefined,
): R2ObjectBinding {
  const parsed = parseStoredMetadata(rawMetadata)
  const uploaded = parsed.uploadedAt !== undefined ? new Date(parsed.uploadedAt) : new Date(0)
  return {
    key,
    size: parsed.size ?? 0,
    etag: etag ?? '',
    uploaded: Number.isNaN(uploaded.getTime()) ? new Date(0) : uploaded,
    ...(parsed.httpMetadata !== undefined ? { httpMetadata: parsed.httpMetadata } : {}),
    ...(parsed.customMetadata !== undefined ? { customMetadata: parsed.customMetadata } : {}),
  }
}

async function toArrayBuffer(value: NetlifyPutValue): Promise<ArrayBuffer> {
  if (value === null) {
    return new ArrayBuffer(0)
  }
  if (typeof value === 'string') {
    const encoded = textEncoder.encode(value)
    return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength)
  }
  if (value instanceof Blob) {
    return value.arrayBuffer()
  }
  if (value instanceof ArrayBuffer) {
    return value
  }
  if (ArrayBuffer.isView(value)) {
    const copy = new Uint8Array(value.byteLength)
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
    return copy.buffer
  }
  return new Response(value).arrayBuffer()
}

function sliceHeaderRange(bytes: Uint8Array, rangeHeaders: Headers): Uint8Array {
  const headerValue = rangeHeaders.get('range')
  if (headerValue === null) {
    return bytes
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(headerValue.trim())
  if (!match || (match[1] === '' && match[2] === '') || bytes.byteLength === 0) {
    return new Uint8Array(0)
  }
  if (match[1] === '') {
    const suffix = Number.parseInt(match[2], 10)
    return suffix <= 0 ? new Uint8Array(0) : bytes.slice(Math.max(0, bytes.byteLength - suffix))
  }
  const start = Number.parseInt(match[1], 10)
  const rawEnd = match[2] !== '' ? Number.parseInt(match[2], 10) : bytes.byteLength - 1
  if (start >= bytes.byteLength || start > rawEnd) {
    return new Uint8Array(0)
  }
  return bytes.slice(start, Math.min(rawEnd + 1, bytes.byteLength))
}

function sliceRangeBytes(bytes: Uint8Array, range: R2RangeBinding | Headers): Uint8Array {
  if (range instanceof Headers) {
    return sliceHeaderRange(bytes, range)
  }
  if (range.suffix !== undefined) {
    return range.suffix <= 0 ? new Uint8Array(0) : bytes.slice(Math.max(0, bytes.byteLength - range.suffix))
  }
  const offset = range.offset ?? 0
  if (offset >= bytes.byteLength) {
    return new Uint8Array(0)
  }
  if (range.length !== undefined) {
    return range.length <= 0
      ? new Uint8Array(0)
      : bytes.slice(offset, Math.min(offset + range.length, bytes.byteLength))
  }
  return bytes.slice(offset)
}

function toReadableStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length })
  let nextIndex = 0
  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex
      nextIndex += 1
      results[currentIndex] = await mapper(items[currentIndex])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return results
}

function createDefaultStore(options: CreateNetlifyBlobsBucketOptions): NetlifyBlobStoreLike {
  const storeName = options.storeName ?? defaultNetlifyBlobsStoreName
  if (options.siteID !== undefined && options.token !== undefined) {
    return getStore({
      name: storeName,
      siteID: options.siteID,
      token: options.token,
    })
  }
  return getStore(storeName)
}

export function createNetlifyBlobsBucket(options: CreateNetlifyBlobsBucketOptions = {}): R2BucketBinding {
  const store = options.store ?? createDefaultStore(options)

  return {
    providerName: 'Netlify Blobs',

    async head(key: string): Promise<R2ObjectBinding | null> {
      const entry = await store.getMetadata(key)
      if (entry === null) {
        return null
      }
      return toR2Object(key, entry.etag, entry.metadata)
    },

    async get(key: string, getOptions?: R2GetOptionsBinding): Promise<R2ObjectBodyBinding | null> {
      if (getOptions?.range !== undefined) {
        const entry = await store.getWithMetadata(key, { type: 'arrayBuffer' })
        if (entry === null) {
          return null
        }
        const fullBytes = new Uint8Array(entry.data)
        const sliced = sliceRangeBytes(fullBytes, getOptions.range)
        const baseObject = toR2Object(key, entry.etag, entry.metadata)
        return {
          ...baseObject,
          size: fullBytes.byteLength,
          body: toReadableStream(sliced),
          async arrayBuffer() {
            return sliced.slice().buffer
          },
          async text() {
            return new TextDecoder().decode(sliced)
          },
        }
      }

      const entry = await store.getWithMetadata(key, { type: 'stream' })
      if (entry === null) {
        return null
      }
      const response = new Response(entry.data)
      return {
        ...toR2Object(key, entry.etag, entry.metadata),
        body: response.body ?? toReadableStream(new Uint8Array(0)),
        async arrayBuffer() {
          return response.arrayBuffer()
        },
        async text() {
          return response.text()
        },
      }
    },

    async put(key: string, value: NetlifyPutValue, putOptions?: R2PutOptionsBinding): Promise<R2ObjectBinding> {
      const buffer = await toArrayBuffer(value)
      const uploadedAt = new Date().toISOString()
      const httpMetadata = extractHttpMetadata(putOptions?.httpMetadata)
      const customMetadata = putOptions?.customMetadata
      const metadata: Record<string, unknown> = {
        size: buffer.byteLength,
        uploadedAt,
        ...(httpMetadata !== undefined ? { httpMetadata } : {}),
        ...(customMetadata !== undefined ? { customMetadata } : {}),
      }
      const written = await store.set(key, buffer, { metadata })
      return toR2Object(key, written.etag, metadata)
    },

    async delete(keys: string | string[]): Promise<void> {
      const keyList = Array.isArray(keys) ? keys : [keys]
      await Promise.all(keyList.map(async key => store.delete(key)))
    },

    async list(listOptions?: R2ListOptionsBinding): Promise<R2ObjectsBinding> {
      const listed = await store.list({
        ...(listOptions?.prefix !== undefined ? { prefix: listOptions.prefix } : {}),
      })
      const startIndex = listOptions?.cursor !== undefined ? Number.parseInt(listOptions.cursor, 10) : 0
      const safeStart = Number.isInteger(startIndex) && startIndex >= 0 ? startIndex : 0
      const limit = listOptions?.limit ?? 1000
      const pageEntries = listed.blobs.slice(safeStart, safeStart + limit)
      const nextIndex = safeStart + pageEntries.length
      const truncated = nextIndex < listed.blobs.length

      // Populate size and metadata eagerly so listAllAssets skips a second serial head() pass
      const objects = await mapWithConcurrency(pageEntries, metadataFetchConcurrency, async blob => {
        const entry = await store.getMetadata(blob.key)
        return toR2Object(blob.key, entry?.etag ?? blob.etag, entry?.metadata)
      })

      return {
        objects,
        truncated,
        ...(truncated ? { cursor: String(nextIndex) } : {}),
      }
    },
  }
}
