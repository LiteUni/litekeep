import type Database from 'better-sqlite3'
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'

const TRACER_NAME = '@liteuni/litekeep-db'

function getOperationType(sql: string): string {
  return sql.trimStart().split(/\s/, 1)[0]?.toUpperCase() ?? 'UNKNOWN'
}

function wrapStatementMethod(
  stmt: Database.Statement,
  method: 'run' | 'get' | 'all',
  sql: string,
  operation: string,
  tracer: ReturnType<typeof trace.getTracer>,
) {
  const original = stmt[method].bind(stmt)
  const spanName = `db.${operation.toLowerCase()}`

  Reflect.set(stmt, method, (...args: unknown[]) => {
    const span = tracer.startSpan(spanName, {
      kind: SpanKind.CLIENT,
      attributes: {
        'db.system': 'sqlite',
        'db.statement': sql,
        'db.operation': operation,
      },
    })

    try {
      const result = original(...args)
      span.setStatus({ code: SpanStatusCode.OK })
      return result
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      })
      span.recordException(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      span.end()
    }
  })
}

/**
 * Instruments a better-sqlite3 Database instance with OpenTelemetry tracing.
 *
 * Wraps `prepare()` so that every `run()`, `get()`, and `all()` call on
 * the returned Statement produces an OTel span with db.system, db.statement,
 * and db.operation attributes.
 *
 * The instrumentation is a no-op when no OTel TracerProvider is registered
 * (i.e. when tracing is disabled), following standard OTel conventions.
 */
export function instrumentDatabase(sqlite: Database.Database): Database.Database {
  const tracer = trace.getTracer(TRACER_NAME)
  const origPrepare = sqlite.prepare.bind(sqlite)

  sqlite.prepare = function (sql: string) {
    const stmt = origPrepare(sql)
    const operation = getOperationType(sql)

    for (const method of ['run', 'get', 'all'] as const) {
      wrapStatementMethod(stmt, method, sql, operation, tracer)
    }

    return stmt
  } as typeof sqlite.prepare

  return sqlite
}
