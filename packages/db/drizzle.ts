import path from 'node:path'
import serverConfig from '@liteuni/litekeep-shared/config'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import dbConfig from './drizzle.config'
import { instrumentDatabase } from './instrumentation'
import * as schema from './schema'
import { openSqliteDatabase } from './sqlite'
import 'dotenv/config'

function openDb() {
  const sqlite = openSqliteDatabase(dbConfig.dbCredentials.url, {
    readOnly: serverConfig.degradedMode,
    walMode: serverConfig.database.walMode,
    cacheSizeMb: serverConfig.database.cacheSizeMb,
  })
  if (serverConfig.tracing.enabled) {
    instrumentDatabase(sqlite)
  }
  return sqlite
}

const globalForDb = globalThis as { __litekeepSqlite?: Database.Database }
const sqlite = (globalForDb.__litekeepSqlite ??= openDb())

export const db = drizzle(sqlite, { schema })
export type DB = typeof db

export function getInMemoryDB(runMigrations: boolean) {
  const mem = new Database(':memory:')
  const memDb = drizzle(mem, { schema, logger: false })
  if (runMigrations) {
    migrate(memDb, {
      migrationsFolder: path.resolve(import.meta.dirname, './drizzle'),
    })
  }
  return memDb
}
