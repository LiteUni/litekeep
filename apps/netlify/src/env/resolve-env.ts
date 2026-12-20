import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { Context } from '@netlify/functions'
import * as process from 'node:process'
import { createNetlifyQueue } from '../queue/netlify-queue'
import { createNetlifyBlobsBucket, defaultNetlifyBlobsStoreName } from '../storage/netlify-blobs'

function readGlobalNetlifyEnv(): Record<string, string | undefined> {
  const netlifyGlobal = Reflect.get(globalThis, 'Netlify') as
    | { env?: { toObject?: () => Record<string, string> } }
    | undefined
  return netlifyGlobal?.env?.toObject?.() ?? {}
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined
}

function mergeStringEnv(
  base: Record<string, string | undefined>,
  override: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  for (const [key, value] of Object.entries(override)) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  return env
}

function deriveSiteOrigin(env: LitekeepEnv): string | undefined {
  const candidate =
    nonEmpty(env.API_URL) ?? nonEmpty(env.PUBLIC_URL) ?? nonEmpty(env.DEPLOY_PRIME_URL) ?? nonEmpty(env.URL)
  if (candidate === undefined) {
    return undefined
  }
  return candidate.replace(/\/+$/, '')
}

export function resolveNetlifyEnv(
  rawEnv: Record<string, string | undefined> = process.env,
  context?: Partial<Context>,
): LitekeepEnv {
  const env: LitekeepEnv = mergeStringEnv(readGlobalNetlifyEnv(), rawEnv)

  const derivedOrigin = nonEmpty(env.DEPLOY_PRIME_URL) ?? nonEmpty(env.URL)
  if (nonEmpty(env.PUBLIC_URL) === undefined && derivedOrigin !== undefined) {
    env.PUBLIC_URL = derivedOrigin
  }
  if (nonEmpty(env.API_URL) === undefined && nonEmpty(env.PUBLIC_URL) !== undefined) {
    env.API_URL = env.PUBLIC_URL
  }

  const hasBlobsContext =
    nonEmpty(env.NETLIFY_BLOBS_CONTEXT) !== undefined || Reflect.get(globalThis, 'netlifyBlobsContext') !== undefined
  const blobsToken = nonEmpty(env.NETLIFY_BLOBS_TOKEN)
  const blobsSiteId = nonEmpty(env.NETLIFY_BLOBS_SITE_ID) ?? nonEmpty(env.NETLIFY_SITE_ID)
  const hasExplicitBlobsAuth = blobsToken !== undefined && blobsSiteId !== undefined

  if (nonEmpty(env.S3_ENDPOINT) === undefined && (hasBlobsContext || hasExplicitBlobsAuth)) {
    const storeName = nonEmpty(env.NETLIFY_BLOBS_STORE) ?? defaultNetlifyBlobsStoreName
    env.ASSETS_BUCKET = createNetlifyBlobsBucket({
      storeName,
      ...(!hasBlobsContext && hasExplicitBlobsAuth ? { siteID: blobsSiteId, token: blobsToken } : {}),
    })
  }

  const siteOrigin = deriveSiteOrigin(env)
  const backgroundUrl = siteOrigin !== undefined ? `${siteOrigin}/.netlify/functions/queue-background` : undefined
  const secret = nonEmpty(env.QUEUE_WEBHOOK_SECRET) ?? nonEmpty(env.BETTER_AUTH_SECRET)
  const waitUntilFn = context?.waitUntil
  const waitUntil =
    typeof waitUntilFn === 'function' ? (promise: Promise<unknown>) => waitUntilFn.call(context, promise) : undefined

  env.QUEUE = createNetlifyQueue({
    ...(backgroundUrl !== undefined ? { backgroundUrl } : {}),
    ...(secret !== undefined ? { secret } : {}),
    ...(waitUntil !== undefined ? { waitUntil } : {}),
    getEnv: () => env,
  })

  return env
}
