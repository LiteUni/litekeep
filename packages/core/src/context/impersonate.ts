import type { AuthedContext } from './context'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { notFound } from '../errors/app-error'

export async function buildImpersonatingAuthedContext(
  userId: string,
  database: DB,
  env: LitekeepEnv,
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
    env,
    req: {
      ip: null,
    },
  }
}
