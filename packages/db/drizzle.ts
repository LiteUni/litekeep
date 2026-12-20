import type { D1DatabaseBinding, LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import { resolveDatabaseConfig } from '@liteuni/litekeep-shared/config'
import { drizzle } from 'drizzle-orm/d1'
import { createLibsqlDatabase } from './libsql'
import * as schema from './schema'

export type DB = DrizzleD1Database<typeof schema>

export function isDatabaseBinding(input: D1DatabaseBinding | LitekeepEnv): input is D1DatabaseBinding {
  return 'prepare' in input && typeof input.prepare === 'function'
}

export function resolveDatabase(env: LitekeepEnv): D1DatabaseBinding {
  const config = resolveDatabaseConfig(env)
  if (config === null) {
    throw new Error('Database is not configured: set LIBSQL_URL or bind DB')
  }
  if (config.kind === 'libsql') {
    return createLibsqlDatabase({ url: config.url, authToken: config.authToken })
  }
  return config.binding
}

export function createDb(input: D1DatabaseBinding | LitekeepEnv): DB {
  const d1 = isDatabaseBinding(input) ? input : resolveDatabase(input)
  return drizzle(d1 as D1Database, { schema })
}
