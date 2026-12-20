import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import * as process from 'node:process'
import { createVercelQueue, createWaitUntilQueue, defaultVercelQueueTopic } from '../queue/vercel-queue'
import { createVercelBlobBucket } from '../storage/vercel-blob'

function copyStringEnv(rawEnv: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(rawEnv)) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  return env
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined
}

function deriveVercelOrigin(env: LitekeepEnv): string | undefined {
  const host = nonEmpty(env.VERCEL_PROJECT_PRODUCTION_URL) ?? nonEmpty(env.VERCEL_URL)
  if (host === undefined) {
    return undefined
  }
  return host.startsWith('http://') || host.startsWith('https://') ? host : `https://${host}`
}

function resolveBlobBucket(env: LitekeepEnv, oidcToken: string | undefined) {
  if (nonEmpty(env.S3_ENDPOINT) !== undefined) {
    return undefined
  }
  const blobToken = nonEmpty(env.BLOB_READ_WRITE_TOKEN)
  const storeId = nonEmpty(env.BLOB_STORE_ID)
  if (blobToken === undefined && (oidcToken === undefined || storeId === undefined)) {
    return undefined
  }
  return createVercelBlobBucket({
    ...(blobToken !== undefined ? { token: blobToken } : {}),
    ...(oidcToken !== undefined ? { oidcToken } : {}),
    ...(storeId !== undefined ? { storeId } : {}),
    access: env.BLOB_ACCESS === 'public' ? 'public' : 'private',
  })
}

export function resolveVercelEnv(rawEnv: Record<string, string | undefined> = process.env): LitekeepEnv {
  const env: LitekeepEnv = copyStringEnv(rawEnv)

  const derivedOrigin = deriveVercelOrigin(env)
  if (nonEmpty(env.PUBLIC_URL) === undefined && derivedOrigin !== undefined) {
    env.PUBLIC_URL = derivedOrigin
  }
  if (nonEmpty(env.API_URL) === undefined && nonEmpty(env.PUBLIC_URL) !== undefined) {
    env.API_URL = env.PUBLIC_URL
  }

  const oidcToken = nonEmpty(env.VERCEL_OIDC_TOKEN)
  const blobBucket = resolveBlobBucket(env, oidcToken)
  if (blobBucket !== undefined) {
    env.ASSETS_BUCKET = blobBucket
  }

  const hasVercelQueueRuntime = env.VERCEL_QUEUE_DISABLED !== 'true' && (env.VERCEL === '1' || oidcToken !== undefined)
  env.QUEUE = hasVercelQueueRuntime
    ? createVercelQueue({ topic: nonEmpty(env.VERCEL_QUEUE_TOPIC) ?? defaultVercelQueueTopic })
    : createWaitUntilQueue({ getEnv: () => env })

  return env
}
