import type { CustomTestContext, TestDB } from '../test-utils'
import { accounts, apiKeys } from '@liteuni/litekeep-db/schema'
import { API_KEY_FULL_ACCESS_SCOPE } from '@liteuni/litekeep-shared/schemas/api-keys'
import bcrypt from 'bcryptjs'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authenticateApiKey, credentialProviderId } from '../../src/auth/index'
import { requireAuthedContext } from '../../src/context/index'
import { apiKeysService } from '../../src/services/index'
import { buildTestContext, createTestUser, defaultBeforeEach } from '../test-utils'

vi.mock('@liteuni/litekeep-shared/config', async original => {
  const mod = await original<typeof import('@liteuni/litekeep-shared/config')>()
  return {
    ...mod,
    default: {
      ...mod.default,
      auth: {
        ...mod.default.auth,
        disablePasswordAuth: false,
      },
    },
  }
})

beforeEach<CustomTestContext>(defaultBeforeEach(false))

async function ctxFromApiKey(db: TestDB, plainKey: string) {
  const { user, apiKey } = await authenticateApiKey(plainKey, db)
  return buildTestContext(db, user, {
    type: 'apiKey',
    keyId: apiKey.keyId,
    scopes: apiKey.scopes,
  })
}

describe('aPI Keys Service', () => {
  describe('create', () => {
    it<CustomTestContext>('rejects a duplicate key name as a bad request', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })
      const ctx = buildTestContext(db, user, { type: 'session' })

      await apiKeysService.create(ctx, { name: 'Test Key' })

      await expect(apiKeysService.create(ctx, { name: 'Test Key' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    })

    it<CustomTestContext>('creates API key successfully', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const result = await apiKeysService.create(ctx, { name: 'Test Key' })

      expect(result.name).toBe('Test Key')
      expect(result.id).toBeDefined()
      expect(result.key).toMatch(/^ak2_[a-f0-9]{20}_[a-f0-9]{32}$/)
      expect(result.createdAt).toBeInstanceOf(Date)
      expect(result.scopes).toEqual([API_KEY_FULL_ACCESS_SCOPE])
    })

    it<CustomTestContext>('creates API key with explicit scopes', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'scoped-create@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const result = await apiKeysService.create(ctx, {
        name: 'Scoped Key',
        scopes: ['bookmarks:read', 'users:read'],
      })

      expect(result.scopes).toEqual(['bookmarks:read', 'users:read'])
    })

    it<CustomTestContext>('requires authentication', async ({ unauthedCtx }) => {
      expect(() => requireAuthedContext(unauthedCtx())).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED' }))
    })
  })

  describe('list', () => {
    it<CustomTestContext>("lists user's API keys", async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })

      await apiKeysService.create(ctx, { name: 'Key 1' })
      await apiKeysService.create(ctx, { name: 'Key 2' })

      const result = await apiKeysService.list(ctx)

      expect(result.keys).toHaveLength(2)
      expect(typeof result.keys[0].id).toBe('string')
      expect(typeof result.keys[0].name).toBe('string')
      expect(result.keys[0].createdAt).toBeInstanceOf(Date)
      expect(typeof result.keys[0].keyId).toBe('string')
      expect(result.keys[0].scopes).toEqual([API_KEY_FULL_ACCESS_SCOPE])
      expect(result.keys[0]).not.toHaveProperty('key')
    })

    it<CustomTestContext>('returns empty list for new user', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const result = await apiKeysService.list(ctx)

      expect(result.keys).toHaveLength(0)
    })

    it<CustomTestContext>('privacy isolation between users', async ({ db }) => {
      const user1 = await createTestUser(db, {
        name: 'User 1',
        email: 'user1@test.com',
        password: 'password123',
      })

      const user2 = await createTestUser(db, {
        name: 'User 2',
        email: 'user2@test.com',
        password: 'password123',
      })

      const ctx1 = buildTestContext(db, user1, { type: 'session' })
      const ctx2 = buildTestContext(db, user2, { type: 'session' })

      await apiKeysService.create(ctx1, { name: 'User 1 Key' })
      await apiKeysService.create(ctx2, { name: 'User 2 Key' })

      const result1 = await apiKeysService.list(ctx1)
      const result2 = await apiKeysService.list(ctx2)

      expect(result1.keys).toHaveLength(1)
      expect(result1.keys[0].name).toBe('User 1 Key')

      expect(result2.keys).toHaveLength(1)
      expect(result2.keys[0].name).toBe('User 2 Key')
    })
  })

  describe('regenerate', () => {
    it<CustomTestContext>('regenerates API key and invalidates old key', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const firstKey = await apiKeysService.create(ctx, { name: 'Test Key' })
      const regeneratedKey = await apiKeysService.regenerate(ctx, {
        id: firstKey.id,
      })

      const validationResult = await apiKeysService.validate(unauthedCtx(), {
        apiKey: regeneratedKey.key,
      })
      expect(validationResult.success).toBe(true)

      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: firstKey.key,
        }),
      ).rejects.toThrow()
    })
  })

  describe('revoke', () => {
    it<CustomTestContext>('revokes API key successfully', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })

      const createdKey = await apiKeysService.create(ctx, { name: 'Test Key' })
      await apiKeysService.revoke(ctx, { id: createdKey.id })

      const remainingKeys = await db.select().from(apiKeys).where(eq(apiKeys.id, createdKey.id))

      expect(remainingKeys).toHaveLength(0)
    })

    it<CustomTestContext>("cannot revoke another user's key", async ({ db }) => {
      const user1 = await createTestUser(db, {
        name: 'User 1',
        email: 'user1@test.com',
        password: 'password123',
      })

      const user2 = await createTestUser(db, {
        name: 'User 2',
        email: 'user2@test.com',
        password: 'password123',
      })

      const ctx1 = buildTestContext(db, user1, { type: 'session' })
      const ctx2 = buildTestContext(db, user2, { type: 'session' })

      const user1Key = await apiKeysService.create(ctx1, { name: 'User 1 Key' })

      await apiKeysService.revoke(ctx2, { id: user1Key.id })

      const remainingKeys = await db.select().from(apiKeys).where(eq(apiKeys.id, user1Key.id))

      expect(remainingKeys).toHaveLength(1)
    })

    it<CustomTestContext>('silently handles non-existent key', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })

      await expect(apiKeysService.revoke(ctx, { id: 'non-existent-id' })).resolves.toBeUndefined()
    })

    it<CustomTestContext>('an API key can revoke itself', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const key = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Mobile App',
        email: user.email,
        password: 'password123',
      })
      const keyCtx = await ctxFromApiKey(db, key.key)

      await apiKeysService.revoke(keyCtx, { id: key.id })

      const remainingKeys = await db.select().from(apiKeys).where(eq(apiKeys.id, key.id))
      expect(remainingKeys).toHaveLength(0)
    })

    it<CustomTestContext>('an API key cannot revoke other keys', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const otherKey = await apiKeysService.create(ctx, { name: 'Other Key' })
      const key = await apiKeysService.create(ctx, { name: 'Caller Key' })
      const keyCtx = await ctxFromApiKey(db, key.key)

      await expect(apiKeysService.revoke(keyCtx, { id: otherKey.id })).rejects.toThrow(
        /API keys can only revoke themselves/,
      )

      const remainingKeys = await db.select().from(apiKeys).where(eq(apiKeys.id, otherKey.id))
      expect(remainingKeys).toHaveLength(1)
    })
  })

  describe('validate', () => {
    it<CustomTestContext>('validates correct API key', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const createdKey = await apiKeysService.create(ctx, { name: 'Test Key' })

      const result = await apiKeysService.validate(unauthedCtx(), {
        apiKey: createdKey.key,
      })

      expect(result.success).toBe(true)
    })

    it<CustomTestContext>('rejects invalid API key', async ({ unauthedCtx }) => {
      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: 'invalid-key',
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>('rejects malformed API key', async ({ unauthedCtx }) => {
      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: 'ak2_invalid',
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>('rejects non-existent key ID', async ({ unauthedCtx }) => {
      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: 'ak2_1234567890abcdef1234_1234567890abcdef1234',
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>('rejects key with wrong secret', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const createdKey = await apiKeysService.create(ctx, { name: 'Test Key' })
      const keyParts = createdKey.key.split('_')
      const wrongKey = `${keyParts[0]}_${keyParts[1]}_wrongsecret123456`

      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: wrongKey,
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>('validates revoked key fails', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })
      const createdKey = await apiKeysService.create(ctx, { name: 'Test Key' })
      await apiKeysService.revoke(ctx, { id: createdKey.id })

      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: createdKey.key,
        }),
      ).rejects.toThrow()
    })
  })

  describe('exchange', () => {
    it<CustomTestContext>('exchanges credentials for API key', async ({ db, unauthedCtx }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'exchange@test.com',
        password: 'password123',
      })

      const result = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Extension Key',
        email: 'exchange@test.com',
        password: 'password123',
      })

      expect(result.name).toBe('Extension Key')
      expect(result.key).toMatch(/^ak2_[a-f0-9]{20}_[a-f0-9]{32}$/)
      expect(result.createdAt).toBeInstanceOf(Date)
      expect(result.scopes).toEqual([API_KEY_FULL_ACCESS_SCOPE])

      const dbKeys = await db.select().from(apiKeys).where(eq(apiKeys.userId, user.id))

      expect(dbKeys).toHaveLength(1)
      expect(dbKeys[0].name).toBe('Extension Key')
    })

    it<CustomTestContext>('stores emails lowercased and matches them case-insensitively', async ({
      db,
      unauthedCtx,
    }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'Mixed.Case@Test.com',
        password: 'password123',
      })
      expect(user.email).toBe('mixed.case@test.com')

      const result = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Extension Key',
        email: 'MIXED.case@test.COM',
        password: 'password123',
      })
      expect(result.name).toBe('Extension Key')
    })

    it<CustomTestContext>('exchanges credentials for API key with explicit scopes', async ({ db, unauthedCtx }) => {
      const user = await createTestUser(db, {
        name: 'Scoped Exchange User',
        email: 'scoped-exchange@test.com',
        password: 'password123',
      })

      const result = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Scoped Extension Key',
        email: 'scoped-exchange@test.com',
        password: 'password123',
        scopes: ['bookmarks:read', 'users:read'],
      })

      expect(result.scopes).toEqual(['bookmarks:read', 'users:read'])

      const dbKeys = await db.select().from(apiKeys).where(eq(apiKeys.userId, user.id))

      expect(dbKeys).toHaveLength(1)
      expect(dbKeys[0].scopes).toEqual(['bookmarks:read', 'users:read'])
    })

    it<CustomTestContext>('rejects wrong password', async ({ db, unauthedCtx }) => {
      await createTestUser(db, {
        name: 'Test User',
        email: 'wrongpass@test.com',
        password: 'password123',
      })

      await expect(async () =>
        apiKeysService.exchange(unauthedCtx(), {
          keyName: 'Extension Key',
          email: 'wrongpass@test.com',
          password: 'wrongpassword',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it<CustomTestContext>('rejects non-existent user', async ({ unauthedCtx }) => {
      await expect(async () =>
        apiKeysService.exchange(unauthedCtx(), {
          keyName: 'Extension Key',
          email: 'nonexistent@test.com',
          password: 'password123',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it<CustomTestContext>('exchanges a legacy salted password', async ({ db, unauthedCtx }) => {
      const user = await createTestUser(db, {
        name: 'Legacy User',
        email: 'legacy@test.com',
      })
      const salt = 'legacy-salt'
      await db.insert(accounts).values({
        userId: user.id,
        accountId: user.id,
        providerId: credentialProviderId,
        password: `bcrypt-salted:${salt}:${await bcrypt.hash(`password123${salt}`, 10)}`,
      })

      await expect(async () =>
        apiKeysService.exchange(unauthedCtx(), {
          keyName: 'Legacy Key',
          email: 'legacy@test.com',
          password: 'wrongpassword',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

      const result = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Legacy Key',
        email: 'legacy@test.com',
        password: 'password123',
      })
      expect(result.name).toBe('Legacy Key')

      const validationResult = await apiKeysService.validate(unauthedCtx(), {
        apiKey: result.key,
      })
      expect(validationResult.success).toBe(true)
    })

    it<CustomTestContext>('rejects user without a credential account', async ({ db, unauthedCtx }) => {
      await createTestUser(db, {
        name: 'OAuth User',
        email: 'oauth-exchange@test.com',
      })

      await expect(async () =>
        apiKeysService.exchange(unauthedCtx(), {
          keyName: 'Extension Key',
          email: 'oauth-exchange@test.com',
          password: 'password123',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })

    it<CustomTestContext>('rejects unverified user when email verification is enabled', async ({ db, env }) => {
      const verifyEnv = {
        ...env,
        EMAIL_VERIFICATION_REQUIRED: 'true',
        EMAIL_FROM: 'test@example.com',
        RESEND_API_KEY: 're_test_key',
      }
      await createTestUser(
        db,
        {
          name: 'Unverified User',
          email: 'unverified@test.com',
          password: 'password123',
        },
        verifyEnv,
      )

      await expect(async () =>
        apiKeysService.exchange(buildTestContext(db, null, null, null, verifyEnv), {
          keyName: 'Extension Key',
          email: 'unverified@test.com',
          password: 'password123',
        }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: 'Email verification is required',
      })
    })
  })

  describe('integration scenarios', () => {
    it<CustomTestContext>('full API key lifecycle', async ({ unauthedCtx, db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'lifecycle@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })

      const createdKey = await apiKeysService.create(ctx, {
        name: 'Lifecycle Test',
      })

      const validationResult = await apiKeysService.validate(unauthedCtx(), {
        apiKey: createdKey.key,
      })
      expect(validationResult.success).toBe(true)

      const listResult = await apiKeysService.list(ctx)
      expect(listResult.keys).toHaveLength(1)
      expect(listResult.keys[0].name).toBe('Lifecycle Test')

      await apiKeysService.revoke(ctx, { id: createdKey.id })

      await expect(async () =>
        apiKeysService.validate(unauthedCtx(), {
          apiKey: createdKey.key,
        }),
      ).rejects.toThrow()

      const finalListResult = await apiKeysService.list(ctx)
      expect(finalListResult.keys).toHaveLength(0)
    })

    it<CustomTestContext>('multiple keys per user', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'multikey@test.com',
        password: 'password123',
      })

      const ctx = buildTestContext(db, user, { type: 'session' })

      await apiKeysService.create(ctx, { name: 'Key 1' })
      const key2 = await apiKeysService.create(ctx, { name: 'Key 2' })
      await apiKeysService.create(ctx, { name: 'Key 3' })

      const listResult = await apiKeysService.list(ctx)
      expect(listResult.keys).toHaveLength(3)

      const keyNames = listResult.keys.map(k => k.name).sort()
      expect(keyNames).toEqual(['Key 1', 'Key 2', 'Key 3'])

      await apiKeysService.revoke(ctx, { id: key2.id })

      const updatedListResult = await apiKeysService.list(ctx)
      expect(updatedListResult.keys).toHaveLength(2)

      const remainingNames = updatedListResult.keys.map(k => k.name).sort()
      expect(remainingNames).toEqual(['Key 1', 'Key 3'])
    })

    it<CustomTestContext>('exchange creates usable key', async ({ db, unauthedCtx }) => {
      await createTestUser(db, {
        name: 'Exchange User',
        email: 'exchangetest@test.com',
        password: 'password123',
      })

      const exchangedKey = await apiKeysService.exchange(unauthedCtx(), {
        keyName: 'Exchange Test Key',
        email: 'exchangetest@test.com',
        password: 'password123',
      })

      const validationResult = await apiKeysService.validate(unauthedCtx(), {
        apiKey: exchangedKey.key,
      })

      expect(validationResult.success).toBe(true)
    })
  })

  describe('scope enforcement', () => {
    it<CustomTestContext>('fullaccess API key auth cannot manage API keys', async ({ db }) => {
      const user = await createTestUser(db, {
        name: 'Meta User',
        email: 'meta@test.com',
        password: 'password123',
      })

      const sessionCtx = buildTestContext(db, user, { type: 'session' })
      const fullAccessKey = await apiKeysService.create(sessionCtx, {
        name: 'Full Access Key',
      })

      const apiKeyCtx = await ctxFromApiKey(db, fullAccessKey.key)

      await expect(async () => apiKeysService.list(apiKeyCtx)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    })
  })

  describe('backward compatibility', () => {
    it<CustomTestContext>('validates version 1 keys continues to work', async ({ db, unauthedCtx }) => {
      const user = await createTestUser(db, {
        name: 'Test User',
        email: 'test@test.com',
        password: 'password123',
      })

      const key = 'ak1_1316296acfe14b7961d5_aa88970c058be93e3c7a'
      await db
        .insert(apiKeys)
        .values({
          name: 'Test Key',
          userId: user.id,
          keyId: '1316296acfe14b7961d5',
          keyHash: '$2a$10$pnJyG.0NPTHImX/nukeUteibD//ztBg4MTjWYRI9n3d54Z/TWvcNC',
        })
        .returning()

      const result = await apiKeysService.validate(unauthedCtx(), {
        apiKey: key,
      })

      expect(result.success).toBe(true)
    })
  })
})
