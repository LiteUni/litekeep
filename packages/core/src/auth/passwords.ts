import type { DB } from '@liteuni/litekeep-db'
import { randomBytes } from 'node:crypto'
import { accounts } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import bcrypt from 'bcryptjs'
import { and, eq } from 'drizzle-orm'
import { forbidden, unauthorized } from '../errors/app-error'

const bcryptSaltRounds = 10

// Real bcrypt hash at the same cost factor so OAuth-only paths burn equivalent CPU
const dummyPasswordHash = bcrypt.hashSync(randomBytes(32).toString('hex'), bcryptSaltRounds)

/** better-auth provider id for email/password accounts (accountId equals user.id) */
export const credentialProviderId = 'credential'

const saltedBcryptPrefix = 'bcrypt-salted:'

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, bcryptSaltRounds)
}

export async function verifyPasswordHash(hash: string, password: string): Promise<boolean> {
  if (!hash.startsWith(saltedBcryptPrefix)) {
    return bcrypt.compare(password, hash)
  }
  const saltAndHash = hash.slice(saltedBcryptPrefix.length)
  const separator = saltAndHash.indexOf(':')
  if (separator === -1) {
    return false
  }
  return bcrypt.compare(password + saltAndHash.slice(0, separator), saltAndHash.slice(separator + 1))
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
    await bcrypt.compare(password, dummyPasswordHash)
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

export async function validatePassword(email: string, password: string, database: DB) {
  if (serverConfig.auth.disablePasswordAuth) {
    throw forbidden('Password authentication is currently disabled')
  }
  const user = await database.query.users.findFirst({
    where: (u, { eq: eqOp }) => eqOp(u.email, email.toLowerCase()),
  })

  if (!user) {
    await bcrypt.compare(password, dummyPasswordHash)
    throw unauthorized('User not found')
  }

  if (!(await verifyUserPassword(database, user.id, password))) {
    throw unauthorized('Wrong password')
  }

  return user
}
