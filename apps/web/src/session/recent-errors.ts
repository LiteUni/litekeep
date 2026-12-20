import type {
  ZProblemReportClientDiagnostics,
  ZProblemReportRecentError,
} from '@liteuni/litekeep-shared/schemas/problem-reports'
import { MAX_PROBLEM_REPORT_RECENT_ERRORS } from '@liteuni/litekeep-shared/constants'
import { onApiError } from '@/api/client'

const recentErrors: ZProblemReportRecentError[] = []
let trackingInstalled = false

function recordClientError(message: string, source?: string): void {
  const entry: ZProblemReportRecentError = {
    message: message.slice(0, 2000),
    source: source !== undefined ? source.slice(0, 500) : undefined,
    timestamp: new Date().toISOString(),
  }
  recentErrors.push(entry)
  if (recentErrors.length > MAX_PROBLEM_REPORT_RECENT_ERRORS) {
    recentErrors.splice(0, recentErrors.length - MAX_PROBLEM_REPORT_RECENT_ERRORS)
  }
}

function getRecentClientErrors(): ZProblemReportRecentError[] {
  return [...recentErrors]
}

export function installClientErrorTracking(): () => void {
  if (trackingInstalled || typeof window === 'undefined') {
    return () => undefined
  }
  trackingInstalled = true

  const offApi = onApiError((err, path, method) => {
    if (err.status >= 500 || err.status === 0) {
      recordClientError(`${method} ${path} -> ${err.status}: ${err.message}`, 'api')
    }
  })

  function onWindowError(event: ErrorEvent): void {
    recordClientError(event.message || 'Unhandled window error', event.filename)
  }

  function onUnhandledRejection(event: PromiseRejectionEvent): void {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason)
    recordClientError(reason, 'unhandledrejection')
  }

  window.addEventListener('error', onWindowError)
  window.addEventListener('unhandledrejection', onUnhandledRejection)

  return () => {
    trackingInstalled = false
    offApi()
    window.removeEventListener('error', onWindowError)
    window.removeEventListener('unhandledrejection', onUnhandledRejection)
  }
}

export function collectClientDiagnostics(theme: string): ZProblemReportClientDiagnostics {
  return {
    pageUrl: typeof window !== 'undefined' ? window.location.href.slice(0, 2000) : undefined,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 1000) : undefined,
    language: typeof navigator !== 'undefined' ? navigator.language.slice(0, 100) : undefined,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone.slice(0, 100),
    viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined,
    screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : undefined,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : undefined,
    theme: theme.slice(0, 50),
    online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    clientTimestamp: new Date().toISOString(),
    recentErrors: getRecentClientErrors(),
  }
}
