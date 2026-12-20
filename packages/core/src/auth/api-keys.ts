import type { DB } from '@liteuni/litekeep-db'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { apiKeys } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { API_KEY_FULL_ACCESS_SCOPE } from '@liteuni/litekeep-shared/schemas/api-keys'
import bcrypt from 'bcryptjs'
import { and, eq } from 'drizzle-orm'
import { unauthorized } from '../errors/app-error'

const apiKeyPrefixV1 = 'ak1'
const apiKeyPrefixV2 = 'ak2'

function generateApiKeySecret() {
  const secret = randomBytes(16).toString('hex')
  return {
    keyId: randomBytes(10).toString('hex'),
    secret,
    secretHash: createHash('sha256').update(secret).digest('base64'),
  }
}

export async function regenerateApiKey(id: string, userId: string, database: DB): Promise<string> {
  const { keyId, secret, secretHash } = generateApiKeySecret()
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
  const { keyId, secret, secretHash } = generateApiKeySecret()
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

export async function authenticateApiKey(key: string, database: DB) {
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
    const candidateHash = createHash('sha256').update(keySecret).digest()
    const expectedHash = Buffer.from(apiKey.keyHash, 'base64')
    validation = candidateHash.length === expectedHash.length && timingSafeEqual(candidateHash, expectedHash)
  }

  if (!validation) {
    throw unauthorized('Invalid API Key')
  }

  // Throttle lastUsedAt writes to at most once every 10 minutes
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000)
  if (getReadOnlyModeError(serverConfig) === null && (!apiKey.lastUsedAt || apiKey.lastUsedAt < tenMinutesAgo)) {
    database
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, apiKey.id))
      .catch(err => {
        console.error('Failed to update API key lastUsedAt:', err)
      })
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
