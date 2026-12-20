import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import type { RateLimitClient, RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import { RateLimiterMemory } from 'rate-limiter-flexible'
import { consumeRateLimit, getRateLimiterCacheKey } from '../../lib/rateLimiter'

export class RateLimiter implements RateLimitClient {
  private limiters = new Map<string, { limiter: RateLimiterMemory; keys: Set<string> }>()

  private getEntry(config: RateLimitConfig) {
    const cacheKey = getRateLimiterCacheKey(config)
    let entry = this.limiters.get(cacheKey)
    if (!entry) {
      entry = {
        limiter: new RateLimiterMemory({
          keyPrefix: config.name,
          points: config.maxRequests,
          duration: config.windowMs / 1000,
        }),
        keys: new Set<string>(),
      }
      this.limiters.set(cacheKey, entry)
    }
    return entry
  }

  async checkRateLimit(config: RateLimitConfig, key: string): Promise<RateLimitResult> {
    if (!key) {
      return { allowed: true }
    }
    const entry = this.getEntry(config)
    entry.keys.add(key)
    return consumeRateLimit(entry.limiter, key)
  }

  async reset(config: RateLimitConfig, key: string): Promise<void> {
    const entry = this.limiters.get(getRateLimiterCacheKey(config))
    if (!entry) {
      return
    }
    await entry.limiter.delete(key)
    entry.keys.delete(key)
  }

  async clear(): Promise<void> {
    await Promise.all(
      [...this.limiters.values()].flatMap(entry => [...entry.keys].map(async key => entry.limiter.delete(key))),
    )
    this.limiters.clear()
  }
}

export class RateLimitProvider implements PluginProvider<RateLimitClient> {
  private client: RateLimiter | null = null

  async getClient(): Promise<RateLimitClient | null> {
    if (!this.client) {
      this.client = new RateLimiter()
    }
    return this.client
  }
}
