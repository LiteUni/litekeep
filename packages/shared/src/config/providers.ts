import type {
  D1DatabaseBinding,
  ImagesBinding,
  LitekeepEnv,
  QueueBinding,
  R2BucketBinding,
  RateLimiterBinding,
  VectorizeIndexBinding,
} from './env'
import { z } from 'zod'

export type DatabaseProviderConfig =
  | { kind: 'libsql'; url: string; authToken?: string; providerName: 'Turso / libSQL' }
  | { kind: 'cloudflare-d1'; binding: D1DatabaseBinding; providerName: 'Cloudflare D1' }

export interface S3StorageConfig {
  kind: 's3'
  endpoint: string
  bucket: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  forcePathStyle: boolean
  providerName: 'S3'
}

export type StorageProviderConfig =
  | S3StorageConfig
  | { kind: 'cloudflare-r2'; binding: R2BucketBinding; providerName: string }

export interface HttpQueueConfig {
  kind: 'http'
  endpointUrl: string
  authToken?: string
  webhookSecret?: string
  headers: Record<string, string>
  providerName: 'HTTP Queue' | 'Upstash QStash'
}

export type QueueProviderConfig =
  | HttpQueueConfig
  | { kind: 'cloudflare-queues'; binding: QueueBinding; providerName: string }

export interface HttpVectorStoreConfig {
  kind: 'http'
  endpointUrl: string
  apiKey?: string
  collection: string
  providerName: 'Qdrant'
}

export type VectorStoreProviderConfig =
  | HttpVectorStoreConfig
  | { kind: 'cloudflare-vectorize'; binding: VectorizeIndexBinding; providerName: 'Cloudflare Vectorize' }

export interface HttpImagesConfig {
  kind: 'http'
  endpointUrl: string
  authToken?: string
  providerName: 'HTTP Images'
}

export type ImagesProviderConfig =
  | HttpImagesConfig
  | { kind: 'cloudflare-images'; binding: ImagesBinding; providerName: 'Cloudflare Images' }

export interface HttpRateLimiterConfig {
  kind: 'redis-rest'
  endpointUrl: string
  token?: string
  providerName: 'Redis REST' | 'Upstash Redis' | 'Vercel KV'
}

export type RateLimiterProviderConfig =
  | HttpRateLimiterConfig
  | { kind: 'cloudflare-rate-limiter'; binding: RateLimiterBinding; providerName: 'Cloudflare Rate Limiting' }

const queueHeadersError = 'QUEUE_HEADERS must be a JSON object of string header values'
const libsqlSchemePattern = /^([a-z][a-z0-9+.-]*):\/\//i
const requiredS3EnvNames = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const

function blankStringToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value
}

function optionalEnvString() {
  return z.preprocess(blankStringToUndefined, z.string().optional())
}

function optionalHttpUrl(envName: string, options?: { trimTrailingSlash?: boolean }) {
  return z.preprocess(
    blankStringToUndefined,
    z
      .string()
      .refine(value => {
        try {
          const { protocol } = new URL(value)
          return protocol === 'http:' || protocol === 'https:'
        } catch {
          return false
        }
      }, `${envName} must use http: or https:`)
      .transform(value => (options?.trimTrailingSlash ? value.replace(/\/+$/, '') : value))
      .optional(),
  )
}

function parseJsonHeaders(raw: string): Record<string, string> | null {
  if (raw.trim() === '') {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') {
      return null
    }
    headers[key] = value
  }
  return headers
}

const queueHeadersSchema = z
  .string()
  .prefault('')
  .transform((raw, ctx): Record<string, string> => {
    const parsed = parseJsonHeaders(raw)
    if (parsed === null) {
      ctx.addIssue({
        code: 'custom',
        message: queueHeadersError,
      })
      return z.NEVER
    }
    return parsed
  })

const optionalLibsqlUrl = z.preprocess(
  blankStringToUndefined,
  z
    .string()
    .superRefine((value, ctx) => {
      try {
        resolveLibsqlEndpoint(value)
      } catch (err) {
        ctx.addIssue({
          code: 'custom',
          message: err instanceof Error ? err.message : 'Invalid LIBSQL_URL',
        })
      }
    })
    .optional(),
)

const databaseEnvShape = {
  LIBSQL_URL: optionalLibsqlUrl,
  LIBSQL_AUTH_TOKEN: optionalEnvString(),
  TURSO_DATABASE_URL: optionalLibsqlUrl,
  TURSO_AUTH_TOKEN: optionalEnvString(),
}

const storageEnvShape = {
  S3_ENDPOINT: optionalHttpUrl('S3_ENDPOINT', { trimTrailingSlash: true }),
  S3_BUCKET: optionalEnvString(),
  S3_REGION: z.preprocess(blankStringToUndefined, z.string().default('auto')),
  S3_ACCESS_KEY_ID: optionalEnvString(),
  S3_SECRET_ACCESS_KEY: optionalEnvString(),
  S3_SESSION_TOKEN: optionalEnvString(),
  S3_FORCE_PATH_STYLE: z.preprocess(
    blankStringToUndefined,
    z
      .string()
      .prefault('true')
      .refine(value => value === 'true' || value === 'false', "S3_FORCE_PATH_STYLE must be 'true' or 'false'")
      .transform(value => value === 'true'),
  ),
}

const queueEnvShape = {
  QUEUE_HTTP_URL: optionalHttpUrl('QUEUE_HTTP_URL'),
  QUEUE_AUTH_TOKEN: optionalEnvString(),
  QUEUE_WEBHOOK_SECRET: optionalEnvString(),
  QUEUE_HEADERS: queueHeadersSchema,
  QSTASH_URL: optionalHttpUrl('QSTASH_URL', { trimTrailingSlash: true }),
  QSTASH_TOKEN: optionalEnvString(),
}

const vectorStoreEnvShape = {
  VECTOR_STORE_URL: optionalHttpUrl('VECTOR_STORE_URL', { trimTrailingSlash: true }),
  VECTOR_STORE_API_KEY: optionalEnvString(),
  VECTOR_STORE_COLLECTION: z.preprocess(blankStringToUndefined, z.string().default('litekeep')),
}

const imagesEnvShape = {
  IMAGES_HTTP_URL: optionalHttpUrl('IMAGES_HTTP_URL'),
  IMAGES_AUTH_TOKEN: optionalEnvString(),
}

const rateLimiterEnvShape = {
  REDIS_REST_URL: optionalHttpUrl('REDIS_REST_URL', { trimTrailingSlash: true }),
  REDIS_REST_TOKEN: optionalEnvString(),
  UPSTASH_REDIS_REST_URL: optionalHttpUrl('UPSTASH_REDIS_REST_URL', { trimTrailingSlash: true }),
  UPSTASH_REDIS_REST_TOKEN: optionalEnvString(),
  KV_REST_API_URL: optionalHttpUrl('KV_REST_API_URL', { trimTrailingSlash: true }),
  KV_REST_API_TOKEN: optionalEnvString(),
}

export const providersEnvShape = {
  ...databaseEnvShape,
  ...storageEnvShape,
  ...queueEnvShape,
  ...vectorStoreEnvShape,
  ...imagesEnvShape,
  ...rateLimiterEnvShape,
}

const databaseEnvSchema = z.object(databaseEnvShape)
const storageEnvSchema = z.object(storageEnvShape)
const queueEnvSchema = z.object(queueEnvShape)
const vectorStoreEnvSchema = z.object(vectorStoreEnvShape)
const imagesEnvSchema = z.object(imagesEnvShape)
const rateLimiterEnvSchema = z.object(rateLimiterEnvShape)

function parseLibsqlUrl(rawUrl: string): { parsed: URL; isLibsqlScheme: boolean } {
  const trimmed = rawUrl.trim()
  const schemeMatch = libsqlSchemePattern.exec(trimmed)
  if (schemeMatch === null) {
    throw new Error(`Invalid LIBSQL_URL: ${rawUrl}`)
  }

  const scheme = schemeMatch[1].toLowerCase()
  const rest = trimmed.slice(schemeMatch[0].length)
  // Map libsql/ws schemes before parsing because WHATWG URL cannot mutate non-special protocols
  let mappedUrl: string
  if (scheme === 'libsql' || scheme === 'wss') {
    mappedUrl = `https://${rest}`
  } else if (scheme === 'ws') {
    mappedUrl = `http://${rest}`
  } else if (scheme === 'https' || scheme === 'http') {
    mappedUrl = trimmed
  } else {
    throw new Error(`Unsupported LIBSQL_URL protocol: ${scheme}:`)
  }

  return { parsed: new URL(mappedUrl), isLibsqlScheme: scheme === 'libsql' }
}

function applyLibsqlTlsParam(parsed: URL, value: string): void {
  const normalizedTls = value.toLowerCase()
  if (normalizedTls === '0' || normalizedTls === 'false') {
    parsed.protocol = 'http:'
  } else if (normalizedTls === '1' || normalizedTls === 'true') {
    parsed.protocol = 'https:'
  } else {
    throw new Error(`Invalid LIBSQL_URL tls parameter: ${value}`)
  }
}

function extractLibsqlQueryParams(parsed: URL, isLibsqlScheme: boolean): string | undefined {
  let urlToken: string | undefined
  for (const [key, value] of [...parsed.searchParams.entries()]) {
    const lowerKey = key.toLowerCase()
    if (lowerKey === 'authtoken' || lowerKey === 'jwt') {
      const trimmedValue = value.trim()
      if (urlToken === undefined && trimmedValue !== '') {
        urlToken = trimmedValue
      }
      parsed.searchParams.delete(key)
    } else if (isLibsqlScheme && lowerKey === 'tls') {
      applyLibsqlTlsParam(parsed, value)
      parsed.searchParams.delete(key)
    }
  }
  return urlToken
}

function formatNormalizedLibsqlUrl(parsed: URL): string {
  // Keep a trailing slash on path prefixes so relative v2/pipeline stays under the prefix
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (trimmedPath === '') {
    if (parsed.search === '' && parsed.hash === '') {
      return parsed.origin
    }
    parsed.pathname = '/'
    return parsed.toString()
  }
  parsed.pathname = `${trimmedPath}/`
  return parsed.toString()
}

export function resolveLibsqlEndpoint(rawUrl: string, authToken?: string): { url: string; authToken?: string } {
  const { parsed, isLibsqlScheme } = parseLibsqlUrl(rawUrl)
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('LIBSQL_URL must not include credentials; pass LIBSQL_AUTH_TOKEN instead')
  }

  const urlToken = extractLibsqlQueryParams(parsed, isLibsqlScheme)
  const normalizedUrl = formatNormalizedLibsqlUrl(parsed)
  const trimmedAuthToken = authToken?.trim()
  const resolvedToken = trimmedAuthToken !== undefined && trimmedAuthToken !== '' ? trimmedAuthToken : urlToken
  return resolvedToken !== undefined ? { url: normalizedUrl, authToken: resolvedToken } : { url: normalizedUrl }
}

const queueTargetUrlSchema = z.object({
  API_URL: optionalHttpUrl('API_URL', { trimTrailingSlash: true }),
  PUBLIC_URL: optionalHttpUrl('PUBLIC_URL', { trimTrailingSlash: true }),
})

const defaultQstashBaseUrl = 'https://qstash.upstash.io'

export function resolveDatabaseConfig(env: LitekeepEnv): DatabaseProviderConfig | null {
  const parsed = databaseEnvSchema.parse(env)
  if (parsed.LIBSQL_URL !== undefined) {
    const endpoint = resolveLibsqlEndpoint(parsed.LIBSQL_URL, parsed.LIBSQL_AUTH_TOKEN ?? parsed.TURSO_AUTH_TOKEN)
    return {
      kind: 'libsql',
      ...endpoint,
      providerName: 'Turso / libSQL',
    }
  }
  if (parsed.TURSO_DATABASE_URL !== undefined) {
    const endpoint = resolveLibsqlEndpoint(
      parsed.TURSO_DATABASE_URL,
      parsed.TURSO_AUTH_TOKEN ?? parsed.LIBSQL_AUTH_TOKEN,
    )
    return {
      kind: 'libsql',
      ...endpoint,
      providerName: 'Turso / libSQL',
    }
  }
  if (env.DB !== undefined) {
    return {
      kind: 'cloudflare-d1',
      binding: env.DB,
      providerName: 'Cloudflare D1',
    }
  }
  return null
}

export function isLibsqlConfigured(env: LitekeepEnv): boolean {
  return resolveDatabaseConfig(env)?.kind === 'libsql'
}

export function isDatabaseConfigured(env: LitekeepEnv): boolean {
  return resolveDatabaseConfig(env) !== null
}

export function resolveStorageConfig(env: LitekeepEnv): StorageProviderConfig | null {
  const parsed = storageEnvSchema.parse(env)
  const {
    S3_ENDPOINT: endpoint,
    S3_BUCKET: bucket,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
  } = parsed
  if (endpoint !== undefined && bucket !== undefined && accessKeyId !== undefined && secretAccessKey !== undefined) {
    return {
      kind: 's3',
      endpoint,
      bucket,
      region: parsed.S3_REGION,
      accessKeyId,
      secretAccessKey,
      ...(parsed.S3_SESSION_TOKEN !== undefined ? { sessionToken: parsed.S3_SESSION_TOKEN } : {}),
      forcePathStyle: parsed.S3_FORCE_PATH_STYLE,
      providerName: 'S3',
    }
  }
  if (endpoint !== undefined || bucket !== undefined || accessKeyId !== undefined || secretAccessKey !== undefined) {
    const missingFields = requiredS3EnvNames.filter(name => parsed[name] === undefined)
    throw new Error(`Incomplete S3 storage configuration; missing: ${missingFields.join(', ')}`)
  }
  if (env.ASSETS_BUCKET !== undefined) {
    return {
      kind: 'cloudflare-r2',
      binding: env.ASSETS_BUCKET,
      providerName: env.ASSETS_BUCKET.providerName ?? 'Cloudflare R2',
    }
  }
  return null
}

export function isStorageConfigured(env: LitekeepEnv): boolean {
  return resolveStorageConfig(env) !== null
}

export function resolveQueueConfig(env: LitekeepEnv): QueueProviderConfig | null {
  const parsed = queueEnvSchema.parse(env)
  if (parsed.QUEUE_HTTP_URL !== undefined) {
    return {
      kind: 'http',
      endpointUrl: parsed.QUEUE_HTTP_URL,
      ...(parsed.QUEUE_AUTH_TOKEN !== undefined ? { authToken: parsed.QUEUE_AUTH_TOKEN } : {}),
      ...(parsed.QUEUE_WEBHOOK_SECRET !== undefined ? { webhookSecret: parsed.QUEUE_WEBHOOK_SECRET } : {}),
      headers: parsed.QUEUE_HEADERS,
      providerName: 'HTTP Queue',
    }
  }
  if (parsed.QSTASH_TOKEN !== undefined) {
    const targetUrls = queueTargetUrlSchema.safeParse(env)
    const targetBaseUrl = targetUrls.success ? (targetUrls.data.API_URL ?? targetUrls.data.PUBLIC_URL) : undefined
    if (targetBaseUrl !== undefined) {
      const qstashBaseUrl = parsed.QSTASH_URL ?? defaultQstashBaseUrl
      // QStash strips its Authorization header before forwarding, so always carry a webhook secret
      const webhookSecret = parsed.QUEUE_WEBHOOK_SECRET ?? parsed.QSTASH_TOKEN
      return {
        kind: 'http',
        endpointUrl: `${qstashBaseUrl}/v2/publish/${targetBaseUrl}/api/internal/queue`,
        authToken: parsed.QSTASH_TOKEN,
        webhookSecret,
        headers: parsed.QUEUE_HEADERS,
        providerName: 'Upstash QStash',
      }
    }
  }
  if (env.QUEUE !== undefined) {
    return {
      kind: 'cloudflare-queues',
      binding: env.QUEUE,
      providerName: env.QUEUE.providerName ?? 'Cloudflare Queues',
    }
  }
  return null
}

export function isQueueConfigured(env: LitekeepEnv): boolean {
  return resolveQueueConfig(env) !== null
}

export function resolveVectorStoreConfig(env: LitekeepEnv): VectorStoreProviderConfig | null {
  const parsed = vectorStoreEnvSchema.parse(env)
  if (parsed.VECTOR_STORE_URL !== undefined) {
    return {
      kind: 'http',
      endpointUrl: parsed.VECTOR_STORE_URL,
      ...(parsed.VECTOR_STORE_API_KEY !== undefined ? { apiKey: parsed.VECTOR_STORE_API_KEY } : {}),
      collection: parsed.VECTOR_STORE_COLLECTION,
      providerName: 'Qdrant',
    }
  }
  if (env.VECTORIZE !== undefined) {
    return {
      kind: 'cloudflare-vectorize',
      binding: env.VECTORIZE,
      providerName: 'Cloudflare Vectorize',
    }
  }
  return null
}

export function isVectorStoreConfigured(env: LitekeepEnv): boolean {
  return resolveVectorStoreConfig(env) !== null
}

export function resolveImagesConfig(env: LitekeepEnv): ImagesProviderConfig | null {
  const parsed = imagesEnvSchema.parse(env)
  if (parsed.IMAGES_HTTP_URL !== undefined) {
    return {
      kind: 'http',
      endpointUrl: parsed.IMAGES_HTTP_URL,
      ...(parsed.IMAGES_AUTH_TOKEN !== undefined ? { authToken: parsed.IMAGES_AUTH_TOKEN } : {}),
      providerName: 'HTTP Images',
    }
  }
  if (env.IMAGES !== undefined) {
    return {
      kind: 'cloudflare-images',
      binding: env.IMAGES,
      providerName: 'Cloudflare Images',
    }
  }
  return null
}

export function isImagesConfigured(env: LitekeepEnv): boolean {
  return resolveImagesConfig(env) !== null
}

export function resolveRateLimiterConfig(env: LitekeepEnv): RateLimiterProviderConfig | null {
  const parsed = rateLimiterEnvSchema.parse(env)
  if (parsed.REDIS_REST_URL !== undefined) {
    return {
      kind: 'redis-rest',
      endpointUrl: parsed.REDIS_REST_URL,
      ...(parsed.REDIS_REST_TOKEN !== undefined ? { token: parsed.REDIS_REST_TOKEN } : {}),
      providerName: 'Redis REST',
    }
  }
  if (parsed.UPSTASH_REDIS_REST_URL !== undefined) {
    return {
      kind: 'redis-rest',
      endpointUrl: parsed.UPSTASH_REDIS_REST_URL,
      ...(parsed.UPSTASH_REDIS_REST_TOKEN !== undefined ? { token: parsed.UPSTASH_REDIS_REST_TOKEN } : {}),
      providerName: 'Upstash Redis',
    }
  }
  if (parsed.KV_REST_API_URL !== undefined) {
    return {
      kind: 'redis-rest',
      endpointUrl: parsed.KV_REST_API_URL,
      ...(parsed.KV_REST_API_TOKEN !== undefined ? { token: parsed.KV_REST_API_TOKEN } : {}),
      providerName: 'Vercel KV',
    }
  }
  if (env.RATE_LIMITER !== undefined) {
    return {
      kind: 'cloudflare-rate-limiter',
      binding: env.RATE_LIMITER,
      providerName: 'Cloudflare Rate Limiting',
    }
  }
  return null
}

export function isRateLimiterConfigured(env: LitekeepEnv): boolean {
  return resolveRateLimiterConfig(env) !== null
}
