import type { AuthedContext } from './context'
import type { DB } from '@liteuni/litekeep-db'
import { db as defaultDb } from '@liteuni/litekeep-db'
import { notFound } from '../errors/app-error'

export async function buildImpersonatingAuthedContext(
  userId: string,
  database: DB = defaultDb,
): Promise<AuthedContext> {
  const user = await database.query.users.findFirst({
    where: (u, { eq }) => eq(u.id, userId),
  })
  if (!user) {
    throw notFound('User not found')
  }
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    auth: { type: 'internal' },
    db: database,
    req: {
      ip: null,
    },
  }
}
