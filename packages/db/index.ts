import type * as schema from './schema'
import type Database from 'better-sqlite3'
import type { ExtractTablesWithRelations } from 'drizzle-orm'
import type { SQLiteTransaction } from 'drizzle-orm/sqlite-core'

export { db, getInMemoryDB } from './drizzle'
export type { DB } from './drizzle'
export * as schema from './schema'
export {
  aliasTable,
  ciLike,
  ciNotLike,
  getDbDialect,
  isUniqueConstraintError,
  sqlByteLength,
  sqlFalse,
  sqlInstr,
} from './helpers'
export type { DbDialect } from './helpers'

export type LitekeepDBTransaction = SQLiteTransaction<
  'sync',
  Database.RunResult,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>
