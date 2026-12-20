import type { Registry } from '@prometheus-io/client'
import { metricsRegistry } from '@liteuni/litekeep-core'
import serverConfig from '@liteuni/litekeep-shared/config'
import { collectDefaultMetrics, Counter, Histogram } from '@prometheus-io/client'
import { Hono } from 'hono'
import { bearerAuth } from 'hono/bearer-auth'
import { createMiddleware } from 'hono/factory'
import { routePath } from 'hono/route'

type HttpMetricLabel = 'method' | 'route' | 'status' | 'ok'

const httpLabelNames: readonly HttpMetricLabel[] = ['method', 'route', 'status', 'ok']

const globalForMetrics = globalThis as typeof globalThis & {
  __litekeepDefaultMetricsRegistries?: WeakSet<Registry>
}

function getOrCreateHttpMetrics(): {
  requestDuration: Histogram<HttpMetricLabel>
  requestsTotal: Counter<HttpMetricLabel>
} {
  const existingDuration = metricsRegistry.getSingleMetric<HttpMetricLabel>('litekeep_http_request_duration_seconds')
  const existingTotal = metricsRegistry.getSingleMetric<HttpMetricLabel>('litekeep_http_requests_total')

  const requestDuration =
    existingDuration instanceof Histogram
      ? existingDuration
      : new Histogram<HttpMetricLabel>({
          name: 'litekeep_http_request_duration_seconds',
          help: 'Duration of HTTP requests in seconds',
          labelNames: httpLabelNames,
          registers: [metricsRegistry],
        })

  const requestsTotal =
    existingTotal instanceof Counter
      ? existingTotal
      : new Counter<HttpMetricLabel>({
          name: 'litekeep_http_requests_total',
          help: 'Total number of HTTP requests',
          labelNames: httpLabelNames,
          registers: [metricsRegistry],
        })

  return { requestDuration, requestsTotal }
}

const httpMetrics = getOrCreateHttpMetrics()

if (serverConfig.prometheus.enabled) {
  const registries = (globalForMetrics.__litekeepDefaultMetricsRegistries ??= new WeakSet<Registry>())
  if (!registries.has(metricsRegistry)) {
    collectDefaultMetrics({ prefix: 'litekeep_', register: metricsRegistry })
    registries.add(metricsRegistry)
  }
}

export const registerMetrics = createMiddleware(async (c, next) => {
  const stopTimer = httpMetrics.requestDuration.startTimer()
  try {
    await next()
  } finally {
    const labels = {
      method: c.req.method,
      route: routePath(c, -1),
      status: String(c.res.status),
      ok: String(c.res.ok),
    }
    stopTimer(labels)
    httpMetrics.requestsTotal.inc(labels)
  }
})

export const metricsRoute = new Hono().get(
  '/',
  bearerAuth({ token: serverConfig.prometheus.metricsToken }),
  async c => {
    const body = await metricsRegistry.metrics()
    return c.text(body, 200, { 'Content-Type': metricsRegistry.contentType })
  },
)
