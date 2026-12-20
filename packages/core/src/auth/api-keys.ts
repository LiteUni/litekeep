import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { apiKeys } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { API_KEY_FULL_ACCESS_SCOPE } from '@liteuni/litekeep-shared/schemas/api-keys'
import bcrypt from 'bcryptjs'
import { and, eq } from 'drizzle-orm'
import { unauthorized } from '../errors/app-error'
import { base64ToBytes, constantTimeEqual, randomHex, sha256Base64, sha256Bytes } from './crypto'

const apiKeyPrefixV1 = 'ak1'
const apiKeyPrefixV2 = 'ak2'

async function generateApiKeySecret() {
  const secret = randomHex(16)
  return {
    keyId: randomHex(10),
    secret,
    secretHash: await sha256Base64(secret),
  }
}

export async function regenerateApiKey(id: string, userId: string, database: DB): Promise<string> {
  const { keyId, secret, secretHash } = await generateApiKeySecret()
  const plain = `${apiKeyPrefixV2}_${keyId}_${secret}`

  const res = await database
    .update(apiKeys)
    .set({
      keyId,
      keyHash: secretHash,
    })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, userId)))
    .returning({ id: apiKeys.id })

  if (res.length === 0) {
    throw new Error('Failed to regenerate API key')
  }
  return plain
}

export async function generateApiKey(name: string, userId: string, database: DB, scopes: ZApiKeyScope[]) {
  const { keyId, secret, secretHash } = await generateApiKeySecret()
  const plain = `${apiKeyPrefixV2}_${keyId}_${secret}`

  const [key] = await database
    .insert(apiKeys)
    .values({
      name,
      userId,
      keyId,
      keyHash: secretHash,
      scopes,
    })
    .returning()

  return {
    id: key.id,
    name: key.name,
    createdAt: key.createdAt,
    key: plain,
    scopes: key.scopes,
  }
}

function parseApiKey(key: string) {
  const parts = key.split('_')
  if (parts.length !== 3) {
    throw unauthorized(`Malformed API key. API keys should have 3 segments, found ${parts.length}`)
  }
  if (parts[0] !== apiKeyPrefixV1 && parts[0] !== apiKeyPrefixV2) {
    throw unauthorized('Malformed API key. Got unexpected key prefix')
  }
  return {
    version: parts[0] === apiKeyPrefixV1 ? (1 as const) : (2 as const),
    keyId: parts[1],
    keySecret: parts[2],
  }
}

export async function authenticateApiKey(key: string, database: DB, env?: LitekeepEnv) {
  const { version, keyId, keySecret } = parseApiKey(key)
  const apiKey = await database.query.apiKeys.findFirst({
    where: (k, { eq: eqOp }) => eqOp(k.keyId, keyId),
    with: {
      user: true,
    },
  })

  if (!apiKey) {
    throw unauthorized('API key not found')
  }

  let validation = false
  if (version === 1) {
    validation = await bcrypt.compare(keySecret, apiKey.keyHash)
  } else {
    const candidateHash = await sha256Bytes(keySecret)
    let expectedHash: Uint8Array
    try {
      expectedHash = base64ToBytes(apiKey.keyHash)
    } catch {
      throw unauthorized('Invalid API Key')
    }
    validation = constantTimeEqual(candidateHash, expectedHash)
  }

  if (!validation) {
    throw unauthorized('Invalid API Key')
  }

  // Throttle lastUsedAt writes to at most once every 10 minutes
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000)
  if (
    getReadOnlyModeError(getServerConfig(env)) === null &&
    (!apiKey.lastUsedAt || apiKey.lastUsedAt < tenMinutesAgo)
  ) {
    try {
      await database.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, apiKey.id))
    } catch (err) {
      console.error('Failed to update API key lastUsedAt:', err)
    }
  }

  return {
    user: apiKey.user,
    apiKey: {
      id: apiKey.id,
      keyId: apiKey.keyId,
      scopes: apiKey.scopes.length > 0 ? apiKey.scopes : ([API_KEY_FULL_ACCESS_SCOPE] as ZApiKeyScope[]),
    },
  }
}
