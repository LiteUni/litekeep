type LogLevel = 'error' | 'warn' | 'info' | 'debug'

const levelPriority: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
}

function normalizeLevel(level: string | undefined, fallback: LogLevel = 'info'): LogLevel {
  const lower = level?.toLowerCase()
  if (lower === 'error' || lower === 'warn' || lower === 'info' || lower === 'debug') {
    return lower
  }
  return fallback
}

function resolveLogLevel(): LogLevel {
  const processObj = Reflect.get(globalThis, 'process') as { env?: Record<string, string | undefined> } | undefined
  return normalizeLevel(processObj?.env?.LOG_LEVEL, 'debug')
}

let activeLevel: LogLevel = resolveLogLevel()

function shouldLog(level: LogLevel): boolean {
  return levelPriority[level] <= levelPriority[activeLevel]
}

function writeLog(level: LogLevel, message: unknown, meta: unknown[]): void {
  if (!shouldLog(level)) {
    return
  }
  const timestamp = new Date().toISOString()
  const prefix = `${timestamp} ${level}:`
  const writer =
    level === 'error'
      ? console.error
      : level === 'warn'
        ? console.warn
        : level === 'debug'
          ? // eslint-disable-next-line no-console
            console.debug
          : // eslint-disable-next-line no-console
            console.info
  writer(prefix, message, ...meta)
}

const logger = {
  setLevel(level: string): void {
    activeLevel = normalizeLevel(level)
  },
  debug(message: unknown, ...meta: unknown[]): void {
    writeLog('debug', message, meta)
  },
  info(message: unknown, ...meta: unknown[]): void {
    writeLog('info', message, meta)
  },
  warn(message: unknown, ...meta: unknown[]): void {
    writeLog('warn', message, meta)
  },
  error(message: unknown, ...meta: unknown[]): void {
    writeLog('error', message, meta)
  },
  log(level: string, message: unknown, ...meta: unknown[]): void {
    writeLog(normalizeLevel(level), message, meta)
  },
}

export function throttledLogger(periodMs: number) {
  let lastLogTime = 0

  return (level: string, message: string) => {
    const now = Date.now()
    if (now - lastLogTime >= periodMs) {
      lastLogTime = now
      logger.log(level, message)
    }
  }
}

export default logger
