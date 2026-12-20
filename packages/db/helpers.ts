import type { AnyColumn, SQL, SQLWrapper } from 'drizzle-orm'
import { like, notLike, sql } from 'drizzle-orm'
import { alias as sqliteAlias } from 'drizzle-orm/sqlite-core'

export type DbDialect = 'sqlite'

export function getDbDialect(): DbDialect {
  return 'sqlite'
}

const uniqueConstraintMessagePattern = /UNIQUE constraint failed|PRIMARY KEY constraint failed/i

/** Returns true if the database error represents a UNIQUE or PRIMARY KEY constraint violation on SQLite or D1 */
export function isUniqueConstraintError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown }
  if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
    return true
  }
  if (typeof err.message === 'string' && uniqueConstraintMessagePattern.test(err.message)) {
    return true
  }
  if (err.cause !== undefined && err.cause !== null) {
    return isUniqueConstraintError(err.cause)
  }
  return false
}

export function ciLike(column: Parameters<typeof like>[0], pattern: string): SQL {
  return like(column, pattern)
}

export function ciNotLike(column: Parameters<typeof notLike>[0], pattern: string): SQL {
  return notLike(column, pattern)
}

export function sqlFalse(): SQL {
  return sql`false`
}

export function sqlInstr(haystack: AnyColumn | SQLWrapper, needle: string | SQLWrapper): SQL<number> {
  return sql<number>`INSTR(${haystack}, ${needle})`
}

export function sqlByteLength(column: AnyColumn | SQLWrapper): SQL<number> {
  return sql<number>`length(CAST(${column} AS BLOB))`
}

export const aliasTable = sqliteAlias
