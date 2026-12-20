import type { CustomTestContext } from '../test-utils'
import { accounts, users } from '@liteuni/litekeep-db/schema'
import bcrypt from 'bcryptjs'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  credentialProviderId,
  hashPassword,
  hasPassword,
  setUserPassword,
  validatePassword,
  verifyPasswordHash,
  verifyUserPassword,
} from '../../src/auth/index'
import { createTestEnv, createTestUser, defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(false))

async function legacySaltedHash(password: string, salt: string) {
  return `bcrypt-salted:${salt}:${await bcrypt.hash(password + salt, 10)}`
}

async function getCredentialAccounts(db: CustomTestContext['db'], userId: string) {
  return db.select().from(accounts).where(eq(accounts.userId, userId))
}

const pbkdf2HashPattern = /^pbkdf2:sha256:100000:([^:]+):([^:]+)$/

describe('hashPassword', () => {
  it('encodes a 16-byte salt and 32-byte key as pbkdf2:sha256:100000', async () => {
    const hash1 = await hashPassword('pass1234')
    const hash2 = await hashPassword('pass1234')
    expect(hash1).not.toContain('pass1234')
    expect(hash1).not.toBe(hash2)
    const match = pbkdf2HashPattern.exec(hash1)
    expect(match).not.toBeNull()
    expect(atob(match![1])).toHaveLength(16)
    expect(atob(match![2])).toHaveLength(32)
  })
})

describe('verifyPasswordHash', () => {
  it('accepts the right password for a pbkdf2 hash', async () => {
    const hash = await hashPassword('pass1234')
    expect(await verifyPasswordHash(hash, 'pass1234')).toBe(true)
  })

  it('rejects the wrong password for a pbkdf2 hash', async () => {
    const hash = await hashPassword('pass1234')
    expect(await verifyPasswordHash(hash, 'wrongpass')).toBe(false)
  })

  it('rejects malformed pbkdf2 hashes', async () => {
    const valid = await hashPassword('pass1234')
    const [, , , salt, key] = valid.split(':')
    expect(await verifyPasswordHash('pbkdf2:sha256:100000:onlysalt', 'pass1234')).toBe(false)
    expect(await verifyPasswordHash(`pbkdf2:sha256:0:${salt}:${key}`, 'pass1234')).toBe(false)
    expect(await verifyPasswordHash(`pbkdf2:sha256:1e5:${salt}:${key}`, 'pass1234')).toBe(false)
    expect(await verifyPasswordHash(`pbkdf2:sha256:100000::${key}`, 'pass1234')).toBe(false)
    expect(await verifyPasswordHash(`pbkdf2:sha256:100000:${salt}:`, 'pass1234')).toBe(false)
    expect(await verifyPasswordHash('pbkdf2:sha256:100000:!!!:@@@', 'pass1234')).toBe(false)
  })

  it('accepts the right password for a legacy raw bcrypt hash', async () => {
    const hash = await bcrypt.hash('pass1234', 10)
    expect(await verifyPasswordHash(hash, 'pass1234')).toBe(true)
  })

  it('rejects the wrong password for a legacy raw bcrypt hash', async () => {
    const hash = await bcrypt.hash('pass1234', 10)
    expect(await verifyPasswordHash(hash, 'wrongpass')).toBe(false)
  })

  it('accepts the right password for a legacy salted hash', async () => {
    const hash = await legacySaltedHash('pass1234', 'some-salt')
    expect(await verifyPasswordHash(hash, 'pass1234')).toBe(true)
  })

  it('rejects the wrong password for a legacy salted hash', async () => {
    const hash = await legacySaltedHash('pass1234', 'some-salt')
    expect(await verifyPasswordHash(hash, 'wrongpass')).toBe(false)
    expect(await verifyPasswordHash(hash, 'pass1234some-salt')).toBe(false)
  })

  it("rejects a legacy hash whose salt doesn't match", async () => {
    const hash = await bcrypt.hash('pass1234real-salt', 10)
    expect(await verifyPasswordHash(`bcrypt-salted:other-salt:${hash}`, 'pass1234')).toBe(false)
  })

  it('rejects a malformed legacy hash without a separator', async () => {
    const hash = await bcrypt.hash('pass1234', 10)
    expect(hash).not.toContain(':')
    expect(await verifyPasswordHash(`bcrypt-salted:${hash}`, 'pass1234')).toBe(false)
    expect(await verifyPasswordHash('bcrypt-salted:', 'pass1234')).toBe(false)
  })
})

describe('setUserPassword', () => {
  it<CustomTestContext>('creates a credential account', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'setpassword@test.com',
    })
    expect(await getCredentialAccounts(db, user.id)).toHaveLength(0)

    await setUserPassword(db, user.id, 'pass1234')

    const userAccounts = await getCredentialAccounts(db, user.id)
    expect(userAccounts).toHaveLength(1)
    expect(userAccounts[0].providerId).toBe(credentialProviderId)
    expect(userAccounts[0].accountId).toBe(user.id)
    expect(userAccounts[0].password).not.toBe('pass1234')
    expect(await verifyUserPassword(db, user.id, 'pass1234')).toBe(true)
  })

  it<CustomTestContext>('overwrites an existing password', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'overwrite@test.com',
      password: 'oldpass123',
    })

    await setUserPassword(db, user.id, 'newpass123')

    expect(await getCredentialAccounts(db, user.id)).toHaveLength(1)
    expect(await verifyUserPassword(db, user.id, 'newpass123')).toBe(true)
    expect(await verifyUserPassword(db, user.id, 'oldpass123')).toBe(false)
  })

  it<CustomTestContext>('replaces a legacy salted password with a pbkdf2 one', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Legacy User',
      email: 'legacy-overwrite@test.com',
    })
    await db.insert(accounts).values({
      userId: user.id,
      accountId: user.id,
      providerId: credentialProviderId,
      password: await legacySaltedHash('oldpass123', 'salt'),
    })
    expect(await verifyUserPassword(db, user.id, 'oldpass123')).toBe(true)

    await setUserPassword(db, user.id, 'newpass123')

    const userAccounts = await getCredentialAccounts(db, user.id)
    expect(userAccounts).toHaveLength(1)
    expect(userAccounts[0].password).toMatch(pbkdf2HashPattern)
    expect(await verifyUserPassword(db, user.id, 'newpass123')).toBe(true)
    expect(await verifyUserPassword(db, user.id, 'oldpass123')).toBe(false)
  })

  it<CustomTestContext>("only touches the given user's account", async ({ db }) => {
    const user1 = await createTestUser(db, {
      name: 'User 1',
      email: 'user1@test.com',
      password: 'user1pass',
    })
    const user2 = await createTestUser(db, {
      name: 'User 2',
      email: 'user2@test.com',
      password: 'user2pass',
    })

    await setUserPassword(db, user1.id, 'newpass123')

    expect(await verifyUserPassword(db, user2.id, 'user2pass')).toBe(true)
    expect(await verifyUserPassword(db, user2.id, 'newpass123')).toBe(false)
  })
})

describe('hasPassword', () => {
  it<CustomTestContext>('is true for users with a password', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'haspassword@test.com',
      password: 'pass1234',
    })
    expect(await hasPassword(db, user.id)).toBe(true)
  })

  it<CustomTestContext>('is false for users without a credential account', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'OAuth User',
      email: 'oauth@test.com',
    })
    await db.insert(accounts).values({
      userId: user.id,
      providerId: 'custom',
      accountId: 'oauth-account-id',
    })
    expect(await hasPassword(db, user.id)).toBe(false)
  })

  it<CustomTestContext>('is false for a credential account without a password', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'nullpassword@test.com',
    })
    await db.insert(accounts).values({
      userId: user.id,
      providerId: credentialProviderId,
      accountId: user.id,
      password: null,
    })
    expect(await hasPassword(db, user.id)).toBe(false)
  })
})

describe('validatePassword', () => {
  it<CustomTestContext>('returns the user for the right password', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'validate@test.com',
      password: 'pass1234',
    })

    const validated = await validatePassword('validate@test.com', 'pass1234', db)
    expect(validated.id).toBe(user.id)
  })

  it<CustomTestContext>('matches emails case-insensitively', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Test User',
      email: 'Mixed.Case@Test.com',
      password: 'pass1234',
    })

    const validated = await validatePassword('MIXED.case@test.COM', 'pass1234', db)
    expect(validated.id).toBe(user.id)
  })

  it<CustomTestContext>('accepts legacy salted passwords', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Legacy User',
      email: 'legacy@test.com',
    })
    await db.insert(accounts).values({
      userId: user.id,
      accountId: user.id,
      providerId: credentialProviderId,
      password: await legacySaltedHash('pass1234', 'legacy-salt'),
    })

    const validated = await validatePassword('legacy@test.com', 'pass1234', db)
    expect(validated.id).toBe(user.id)
    await expect(async () => validatePassword('legacy@test.com', 'wrongpass', db)).rejects.toThrow(/Wrong password/)
  })

  it<CustomTestContext>('rejects the wrong password', async ({ db }) => {
    await createTestUser(db, {
      name: 'Test User',
      email: 'wrongpass@test.com',
      password: 'pass1234',
    })

    await expect(async () => validatePassword('wrongpass@test.com', 'wrongpass', db)).rejects.toThrow(/Wrong password/)
  })

  it<CustomTestContext>('rejects unknown users', async ({ db }) => {
    await expect(async () => validatePassword('nobody@test.com', 'pass1234', db)).rejects.toThrow(/User not found/)
  })

  it<CustomTestContext>('rejects users without a credential account', async ({ db }) => {
    const [user] = await db.insert(users).values({ name: 'OAuth User', email: 'oauth@test.com' }).returning()
    await db.insert(accounts).values({
      userId: user.id,
      providerId: 'custom',
      accountId: 'oauth-account-id',
    })

    await expect(async () => validatePassword('oauth@test.com', 'pass1234', db)).rejects.toThrow(/Wrong password/)
  })

  it<CustomTestContext>('rejects everything when password auth is disabled', async ({ db }) => {
    await createTestUser(db, {
      name: 'Test User',
      email: 'disabled@test.com',
      password: 'pass1234',
    })

    const env = createTestEnv({ DISABLE_PASSWORD_AUTH: 'true' })
    await expect(async () => validatePassword('disabled@test.com', 'pass1234', db, env)).rejects.toThrow(
      /Password authentication is currently disabled/,
    )
  })
})
