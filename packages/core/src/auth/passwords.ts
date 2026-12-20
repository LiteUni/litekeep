import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { accounts } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { and, eq } from 'drizzle-orm'
import { forbidden, unauthorized } from '../errors/app-error'
import { base64ToBytes, bytesToBase64, constantTimeEqual, randomHex } from './crypto'

const pbkdf2Prefix = 'pbkdf2:sha256:'
const pbkdf2Iterations = 100_000
const pbkdf2SaltByteLength = 16
const pbkdf2KeyBitLength = 256
const saltedBcryptPrefix = 'bcrypt-salted:'
const textEncoder = new TextEncoder()

async function derivePbkdf2Key(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  bitLength: number,
): Promise<Uint8Array> {
  const keyMaterial = await globalThis.crypto.subtle.importKey('raw', textEncoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    bitLength,
  )
  return new Uint8Array(derivedBits)
}

async function verifyPbkdf2Hash(hash: string, password: string): Promise<boolean> {
  const parts = hash.slice(pbkdf2Prefix.length).split(':')
  if (parts.length !== 3) {
    return false
  }
  const [iterationsText, saltBase64, expectedKeyBase64] = parts
  if (!/^\d+$/.test(iterationsText) || saltBase64.length === 0 || expectedKeyBase64.length === 0) {
    return false
  }
  const iterations = Number(iterationsText)
  if (!Number.isSafeInteger(iterations) || iterations <= 0) {
    return false
  }
  let salt: Uint8Array<ArrayBuffer>
  let expectedKey: Uint8Array
  try {
    salt = base64ToBytes(saltBase64)
    expectedKey = base64ToBytes(expectedKeyBase64)
  } catch {
    return false
  }
  if (salt.length === 0 || expectedKey.length === 0) {
    return false
  }
  const derivedKey = await derivePbkdf2Key(password, salt, iterations, expectedKey.length * 8)
  return constantTimeEqual(derivedKey, expectedKey)
}

// Computed lazily because Workers forbid random value generation at global scope
let dummyPasswordHashPromise: Promise<string> | null = null
async function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHashPromise ??= hashPassword(randomHex(32))
  return dummyPasswordHashPromise
}

/** better-auth provider id for email/password accounts (accountId equals user.id) */
export const credentialProviderId = 'credential'

export async function hashPassword(password: string): Promise<string> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(pbkdf2SaltByteLength))
  const derivedKey = await derivePbkdf2Key(password, salt, pbkdf2Iterations, pbkdf2KeyBitLength)
  return `${pbkdf2Prefix}${pbkdf2Iterations}:${bytesToBase64(salt)}:${bytesToBase64(derivedKey)}`
}

export async function verifyPasswordHash(hash: string, password: string): Promise<boolean> {
  if (hash.startsWith(pbkdf2Prefix)) {
    return verifyPbkdf2Hash(hash, password)
  }
  let candidate = password
  let targetHash = hash
  if (hash.startsWith(saltedBcryptPrefix)) {
    const saltAndHash = hash.slice(saltedBcryptPrefix.length)
    const separator = saltAndHash.indexOf(':')
    if (separator === -1) {
      return false
    }
    candidate = password + saltAndHash.slice(0, separator)
    targetHash = saltAndHash.slice(separator + 1)
  }
  const { default: bcrypt } = await import('bcryptjs')
  return bcrypt.compare(candidate, targetHash)
}

async function getCredentialAccount(database: DB, userId: string) {
  return database.query.accounts.findFirst({
    where: and(eq(accounts.userId, userId), eq(accounts.providerId, credentialProviderId)),
    columns: {
      password: true,
    },
  })
}

export async function hasPassword(database: DB, userId: string): Promise<boolean> {
  const account = await getCredentialAccount(database, userId)
  return account?.password !== undefined && account.password !== null && account.password.length > 0
}

export async function verifyUserPassword(database: DB, userId: string, password: string): Promise<boolean> {
  const account = await getCredentialAccount(database, userId)
  if (account?.password === undefined || account.password === null || account.password.length === 0) {
    await verifyPasswordHash(await getDummyPasswordHash(), password)
    return false
  }
  return verifyPasswordHash(account.password, password)
}

export async function setUserPassword(database: DB, userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password)
  await database
    .insert(accounts)
    .values({
      userId,
      accountId: userId,
      providerId: credentialProviderId,
      password: hash,
    })
    .onConflictDoUpdate({
      target: [accounts.providerId, accounts.accountId],
      set: { password: hash, updatedAt: new Date() },
    })
}

export async function validatePassword(email: string, password: string, database: DB, env?: LitekeepEnv) {
  if (getServerConfig(env).auth.disablePasswordAuth) {
    throw forbidden('Password authentication is currently disabled')
  }
  const user = await database.query.users.findFirst({
    where: (u, { eq: eqOp }) => eqOp(u.email, email.toLowerCase()),
  })

  if (!user) {
    await verifyPasswordHash(await getDummyPasswordHash(), password)
    throw unauthorized('User not found')
  }

  if (!(await verifyUserPassword(database, user.id, password))) {
    throw unauthorized('Wrong password')
  }

  return user
}
