import type { InStatement, InValue, ResultSet } from '@libsql/client/web'
import type { D1DatabaseBinding, D1PreparedStatementBinding, D1ResultBinding } from '@liteuni/litekeep-shared/config'
import { createClient } from '@libsql/client/web'
import { resolveLibsqlEndpoint } from '@liteuni/litekeep-shared/config'

export interface LibsqlDatabaseOptions {
  url: string
  authToken?: string
  fetchImpl?: typeof fetch
}

const minSafeInteger = BigInt(Number.MIN_SAFE_INTEGER)
const maxSafeInteger = BigInt(Number.MAX_SAFE_INTEGER)

function encodeBindValue(value: unknown): InValue {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Cannot bind non-finite number to libSQL: ${value}`)
    }
    return value
  }
  if (typeof value === 'bigint' || typeof value === 'string') {
    return value
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value)
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  throw new TypeError(`Unsupported libSQL bind parameter type: ${typeof value}`)
}

function decodeResultValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value >= minSafeInteger && value <= maxSafeInteger ? Number(value) : value
  }
  if (value instanceof ArrayBuffer) {
    return Array.from(new Uint8Array(value))
  }
  if (value instanceof Uint8Array) {
    return Array.from(value)
  }
  return value
}

function toRawRows(resultSet: ResultSet): unknown[][] {
  return resultSet.rows.map(row =>
    Array.from({ length: resultSet.columns.length }, (_, i) => decodeResultValue(row[i])),
  )
}

function toObjectRows<T>(resultSet: ResultSet): T[] {
  return resultSet.rows.map(row => {
    const record: Record<string, unknown> = {}
    for (let i = 0; i < resultSet.columns.length; i += 1) {
      record[resultSet.columns[i]] = decodeResultValue(row[i])
    }
    return record as T
  })
}

function toD1Result<T>(resultSet: ResultSet): D1ResultBinding<T> {
  return {
    results: toObjectRows<T>(resultSet),
    success: true,
    meta: {
      changes: resultSet.rowsAffected,
      last_row_id: Number(resultSet.lastInsertRowid ?? 0),
      duration: 0,
    },
  }
}

export function createLibsqlDatabase(options: LibsqlDatabaseOptions): D1DatabaseBinding {
  const resolved = resolveLibsqlEndpoint(options.url, options.authToken)
  // Wrap globalThis.fetch so detached calls preserve Workers binding and honor test stubs
  const fetchFn: typeof fetch = options.fetchImpl ?? (async (input, init) => globalThis.fetch(input, init))
  const client = createClient({
    url: resolved.url,
    authToken: resolved.authToken,
    intMode: 'bigint',
    fetch: fetchFn,
  })

  const statementSpecs = new WeakMap<D1PreparedStatementBinding, { sql: string; values: readonly unknown[] }>()

  function createStatement(sql: string, values: readonly unknown[]): D1PreparedStatementBinding {
    const statement: D1PreparedStatementBinding = {
      // Return a new statement on bind() because drizzle-orm/d1 reuses prepared statements across calls
      bind(...nextValues: unknown[]): D1PreparedStatementBinding {
        return createStatement(sql, nextValues)
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const resultSet = await client.execute({ sql, args: values.map(encodeBindValue) })
        const rows = toObjectRows<Record<string, unknown>>(resultSet)
        if (rows.length === 0) {
          return null
        }
        if (colName !== undefined) {
          return (rows[0][colName] ?? null) as T | null
        }
        return rows[0] as T
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>> {
        return toD1Result<T>(await client.execute({ sql, args: values.map(encodeBindValue) }))
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>> {
        return toD1Result<T>(await client.execute({ sql, args: values.map(encodeBindValue) }))
      },
      async raw<T = unknown[]>(): Promise<T[]> {
        return toRawRows(await client.execute({ sql, args: values.map(encodeBindValue) })) as T[]
      },
    }
    statementSpecs.set(statement, { sql, values })
    return statement
  }

  return {
    prepare(query: string): D1PreparedStatementBinding {
      return createStatement(query, [])
    },
    async batch<T = unknown>(statements: D1PreparedStatementBinding[]): Promise<D1ResultBinding<T>[]> {
      if (statements.length === 0) {
        return []
      }
      const inStatements: InStatement[] = statements.map(statement => {
        const spec = statementSpecs.get(statement)
        if (!spec) {
          throw new Error('Batch statement was not created by this libSQL database')
        }
        return { sql: spec.sql, args: spec.values.map(encodeBindValue) }
      })
      const results = await client.batch(inStatements, 'write')
      return results.map(resultSet => toD1Result<T>(resultSet))
    },
    async exec(query: string): Promise<{ count: number; duration: number }> {
      await client.executeMultiple(query)
      return { count: 1, duration: 0 }
    },
    async dump(): Promise<ArrayBuffer> {
      throw new Error('Database dump is not supported on libSQL HTTP connections')
    },
  }
}
