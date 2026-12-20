import type { Context } from 'hono'
import serverConfig from '@liteuni/litekeep-shared/config'
import { collectDefaultMetrics, Counter, Histogram, Registry } from '@prometheus-io/client'

export const registry = new Registry()

if (serverConfig.prometheus.enabled) {
  // Default metrics start a recurring event-loop sampler and a GC observer;
  // without a configured token, the metrics endpoint is inaccessible
  collectDefaultMetrics({ prefix: 'litekeep_', register: registry })
}

export async function printMetrics(c: Context) {
  return c.text(await registry.metrics(), 200, { 'Content-Type': registry.contentType })
}

export const workerStatsCounter = new Counter({
  name: 'litekeep_worker_stats',
  help: 'Stats for each worker',
  labelNames: ['worker_name', 'status'],
})

export const crawlerStatusCodeCounter = new Counter({
  name: 'litekeep_crawler_status_codes_total',
  help: 'HTTP status codes encountered during crawling',
  labelNames: ['status_code', 'proxy'],
})

export const bookmarkCrawlLatencyHistogram = new Histogram({
  name: 'litekeep_bookmark_crawl_latency_seconds',
  help: 'Latency from bookmark creation to crawl completion (excludes recrawls and imports)',
  buckets: [0.1, 0.25, 0.5, 1, 2.5, 5, 7.5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1200],
})

registry.registerMetric(workerStatsCounter)
registry.registerMetric(crawlerStatusCodeCounter)
registry.registerMetric(bookmarkCrawlLatencyHistogram)
