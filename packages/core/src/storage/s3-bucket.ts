import type {
  LitekeepEnv,
  R2BucketBinding,
  R2GetOptionsBinding,
  R2HttpMetadataBinding,
  R2ListOptionsBinding,
  R2ObjectBinding,
  R2ObjectBodyBinding,
  R2ObjectsBinding,
  R2PutOptionsBinding,
  R2RangeBinding,
  S3StorageConfig,
} from '@liteuni/litekeep-shared/config'
import { resolveStorageConfig } from '@liteuni/litekeep-shared/config'
import { AwsV4Signer } from 'aws4fetch'
import { XMLBuilder, XMLParser } from 'fast-xml-parser'
import SparkMD5 from 'spark-md5'

const textEncoder = new TextEncoder()
const maxDeleteBatchSize = 1000
const emptyPayloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const metadataHeaderPrefix = 'x-amz-meta-'

const xmlBuilder = new XMLBuilder({ suppressBooleanAttributes: false })
const xmlParser = new XMLParser({
  parseTagValue: false,
  trimValues: false,
  isArray: name => name === 'Contents' || name === 'Error',
})

type S3PutBody = ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null
type S3ClientConfig = Omit<S3StorageConfig, 'kind' | 'providerName'> & { fetchImpl?: typeof fetch }

interface S3ListEntry {
  Key?: string
  Size?: string
  ETag?: string
  LastModified?: string
}

interface S3ListResponse {
  ListBucketResult?: {
    IsTruncated?: string
    NextContinuationToken?: string
    Contents?: S3ListEntry[]
  }
}

interface S3DeleteErrorEntry {
  Key?: string
  Code?: string
  Message?: string
}

interface S3DeleteResponse {
  DeleteResult?: {
    Error?: S3DeleteErrorEntry[]
  }
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function encodeObjectKey(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/')
}

function buildSortedQueryString(params: Array<[string, string]>): string {
  return params
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .sort(([keyA, valA], [keyB, valB]) =>
      keyA !== keyB ? (keyA < keyB ? -1 : 1) : valA !== valB ? (valA < valB ? -1 : 1) : 0,
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(data: BufferSource): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', data))
}

function computeMd5Base64(input: Uint8Array): string {
  const slice = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer
  return btoa(SparkMD5.ArrayBuffer.hash(slice, true))
}

function decodeMetadataValue(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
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

function parseObjectSize(status: number, headers: Headers): number {
  if (status === 206) {
    const contentRange = headers.get('content-range')
    const match = contentRange !== null ? /\/(\d+)$/.exec(contentRange) : null
    if (match) {
      return Number(match[1])
    }
  }
  return Number(headers.get('content-length') ?? '0')
}

function parseObjectMetadata(key: string, status: number, headers: Headers): R2ObjectBinding {
  const httpMetadata = extractHttpMetadata(headers)
  const customMetadata: Record<string, string> = {}
  headers.forEach((value, name) => {
    if (!name.startsWith(metadataHeaderPrefix)) {
      return
    }
    const rawKey = name.slice(metadataHeaderPrefix.length)
    // Reverse lowercase HTTP header folding for the standard fileName field
    const metaKey = rawKey === 'filename' ? 'fileName' : rawKey
    customMetadata[metaKey] = decodeMetadataValue(value)
  })
  const lastModified = headers.get('last-modified')
  return {
    key,
    size: parseObjectSize(status, headers),
    etag: headers.get('etag') ?? '',
    uploaded: lastModified !== null && lastModified !== '' ? new Date(lastModified) : new Date(0),
    ...(httpMetadata ? { httpMetadata } : {}),
    ...(Object.keys(customMetadata).length > 0 ? { customMetadata } : {}),
  }
}

async function inspectPutBody(body: S3PutBody): Promise<{ payloadHash: string; size: number }> {
  if (body === null) {
    return { payloadHash: emptyPayloadHash, size: 0 }
  }
  if (typeof body === 'string') {
    const bytes = textEncoder.encode(body)
    return { payloadHash: await sha256Hex(bytes), size: bytes.byteLength }
  }
  if (body instanceof ArrayBuffer) {
    return { payloadHash: await sha256Hex(body), size: body.byteLength }
  }
  if (ArrayBuffer.isView(body)) {
    const view = new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.byteLength)
    return { payloadHash: await sha256Hex(view), size: body.byteLength }
  }
  return {
    payloadHash: 'UNSIGNED-PAYLOAD',
    size: body instanceof Blob ? body.size : 0,
  }
}

async function assertOkResponse(response: Response, action: string, target: string): Promise<void> {
  if (response.ok) {
    return
  }
  const detail = (await response.text().catch(() => '')).trim()
  throw new Error(`S3 ${action} failed for ${target} (${response.status})${detail ? `: ${detail}` : ''}`)
}

function parseDeleteErrors(xml: string): string[] {
  const parsed = xmlParser.parse(xml) as S3DeleteResponse
  const entries = parsed.DeleteResult?.Error ?? []
  return entries.map(entry => {
    const key = entry.Key ?? '<unknown>'
    const code = entry.Code ?? 'Error'
    const message = entry.Message
    return `${key}: ${code}${message !== undefined && message !== '' ? ` (${message})` : ''}`
  })
}

function parseListResponse(xml: string): R2ObjectsBinding {
  const parsed = xmlParser.parse(xml) as S3ListResponse
  const result = parsed.ListBucketResult
  const objects: R2ObjectBinding[] = []
  for (const entry of result?.Contents ?? []) {
    if (entry.Key === undefined) {
      continue
    }
    objects.push({
      key: entry.Key,
      size: Number(entry.Size ?? '0'),
      etag: entry.ETag ?? '',
      uploaded:
        entry.LastModified !== undefined && entry.LastModified !== '' ? new Date(entry.LastModified) : new Date(0),
    })
  }
  const truncated = result?.IsTruncated === 'true'
  const cursor = result?.NextContinuationToken
  return {
    objects,
    truncated,
    ...(truncated && cursor !== undefined ? { cursor } : {}),
  }
}

export function createS3Bucket(config: S3ClientConfig): R2BucketBinding {
  const endpointUrl = new URL(config.endpoint)
  const basePath = endpointUrl.pathname.replace(/\/+$/, '')
  const host = config.forcePathStyle ? endpointUrl.host : `${config.bucket}.${endpointUrl.host}`
  const origin = config.forcePathStyle ? endpointUrl.origin : `${endpointUrl.protocol}//${host}`
  const bucketPath = config.forcePathStyle ? `${basePath}/${encodeRfc3986(config.bucket)}` : basePath || '/'
  const fetchFn: typeof fetch = config.fetchImpl ?? (async (input, init) => globalThis.fetch(input, init))

  function resolvePath(key?: string): string {
    if (key === undefined) {
      return bucketPath
    }
    const prefix = config.forcePathStyle ? bucketPath : basePath
    return `${prefix}/${encodeObjectKey(key)}`
  }

  async function signedFetch({
    method,
    key,
    queryParams = [],
    headers = new Headers(),
    body,
    payloadHash = emptyPayloadHash,
  }: {
    method: string
    key?: string
    queryParams?: Array<[string, string]>
    headers?: Headers
    body?: BodyInit | null
    payloadHash?: string
  }): Promise<Response> {
    const canonicalUri = resolvePath(key)
    const queryString = buildSortedQueryString(queryParams)
    const url = queryString ? `${origin}${canonicalUri}?${queryString}` : `${origin}${canonicalUri}`
    headers.set('x-amz-content-sha256', payloadHash)
    const signer = new AwsV4Signer({
      url,
      method,
      headers,
      body: body ?? undefined,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      sessionToken: config.sessionToken,
      region: config.region,
      service: 's3',
      allHeaders: true,
    })
    const signed = await signer.sign()
    return fetchFn(signed.url.toString(), {
      method: signed.method,
      headers: signed.headers,
      body: body ?? undefined,
    })
  }

  async function deleteSingle(key: string): Promise<void> {
    const response = await signedFetch({ method: 'DELETE', key })
    if (response.status === 404) {
      return
    }
    await assertOkResponse(response, 'DELETE', key)
  }

  async function deleteBatch(keys: string[]): Promise<void> {
    for (let offset = 0; offset < keys.length; offset += maxDeleteBatchSize) {
      const chunk = keys.slice(offset, offset + maxDeleteBatchSize)
      const xmlBody = xmlBuilder.build({
        Delete: {
          Quiet: 'true',
          Object: chunk.map(key => ({ Key: key })),
        },
      })
      const xmlBytes = textEncoder.encode(xmlBody)
      const headers = new Headers({
        'content-type': 'application/xml',
        'content-md5': computeMd5Base64(xmlBytes),
      })
      const response = await signedFetch({
        method: 'POST',
        queryParams: [['delete', '']],
        headers,
        body: xmlBytes,
        payloadHash: await sha256Hex(xmlBytes),
      })
      await assertOkResponse(response, 'DeleteObjects', config.bucket)
      const errors = parseDeleteErrors(await response.text())
      if (errors.length > 0) {
        throw new Error(`S3 batch delete failed: ${errors.join('; ')}`)
      }
    }
  }

  return {
    async head(key: string): Promise<R2ObjectBinding | null> {
      const response = await signedFetch({ method: 'HEAD', key })
      if (response.status === 404) {
        return null
      }
      await assertOkResponse(response, 'HEAD', key)
      return parseObjectMetadata(key, response.status, response.headers)
    },

    async get(key: string, options?: R2GetOptionsBinding): Promise<R2ObjectBodyBinding | null> {
      const headers = new Headers()
      const rangeHeader = options?.range ? formatRangeHeader(options.range) : undefined
      if (rangeHeader !== undefined && rangeHeader !== '') {
        headers.set('range', rangeHeader)
      }
      const response = await signedFetch({ method: 'GET', key, headers })
      if (response.status === 404) {
        return null
      }
      await assertOkResponse(response, 'GET', key)
      const metadata = parseObjectMetadata(key, response.status, response.headers)
      return {
        ...metadata,
        body: response.body ?? new ReadableStream(),
        arrayBuffer: async () => response.arrayBuffer(),
        text: async () => response.text(),
      }
    },

    async put(key: string, value: S3PutBody, options?: R2PutOptionsBinding): Promise<R2ObjectBinding> {
      const headers = new Headers()
      const httpMetadata = extractHttpMetadata(options?.httpMetadata)
      if (httpMetadata?.contentType !== undefined && httpMetadata.contentType !== '') {
        headers.set('content-type', httpMetadata.contentType)
      }
      if (httpMetadata?.contentDisposition !== undefined && httpMetadata.contentDisposition !== '') {
        headers.set('content-disposition', httpMetadata.contentDisposition)
      }
      if (httpMetadata?.cacheControl !== undefined && httpMetadata.cacheControl !== '') {
        headers.set('cache-control', httpMetadata.cacheControl)
      }
      const customEntries = options?.customMetadata ? Object.entries(options.customMetadata) : []
      for (const [metaKey, metaValue] of customEntries) {
        headers.set(`${metadataHeaderPrefix}${metaKey.toLowerCase()}`, encodeURIComponent(metaValue))
      }
      const { payloadHash, size } = await inspectPutBody(value)
      const response = await signedFetch({
        method: 'PUT',
        key,
        headers,
        body: value as BodyInit | null,
        payloadHash,
      })
      await assertOkResponse(response, 'PUT', key)
      return {
        key,
        size,
        etag: response.headers.get('etag') ?? '',
        uploaded: new Date(),
        ...(httpMetadata ? { httpMetadata } : {}),
        ...(customEntries.length > 0 ? { customMetadata: options?.customMetadata } : {}),
      }
    },

    async delete(keys: string | string[]): Promise<void> {
      if (typeof keys === 'string') {
        await deleteSingle(keys)
        return
      }
      if (keys.length === 0) {
        return
      }
      if (keys.length === 1) {
        await deleteSingle(keys[0])
        return
      }
      await deleteBatch(keys)
    },

    async list(options?: R2ListOptionsBinding): Promise<R2ObjectsBinding> {
      const queryParams: Array<[string, string]> = [['list-type', '2']]
      if (options?.limit !== undefined) {
        queryParams.push(['max-keys', String(options.limit)])
      }
      if (options?.prefix !== undefined) {
        queryParams.push(['prefix', options.prefix])
      }
      if (options?.cursor !== undefined) {
        queryParams.push(['continuation-token', options.cursor])
      }
      const response = await signedFetch({ method: 'GET', queryParams })
      await assertOkResponse(response, 'ListObjectsV2', config.bucket)
      return parseListResponse(await response.text())
    },
  }
}

export function resolveAssetsBucket(env: LitekeepEnv): R2BucketBinding {
  const storage = resolveStorageConfig(env)
  if (!storage) {
    throw new Error('Asset storage is not configured: set S3_* or bind ASSETS_BUCKET')
  }
  return storage.kind === 's3' ? createS3Bucket(storage) : storage.binding
}
