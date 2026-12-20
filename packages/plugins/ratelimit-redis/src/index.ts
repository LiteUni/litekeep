import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import type { RateLimitClient, RateLimitConfig, RateLimitResult } from '@liteuni/litekeep-shared/ratelimiting'
import type { RedisClientType } from 'redis'
import logger, { throttledLogger } from '@liteuni/litekeep-shared/logger'
import { RateLimiterRedis } from 'rate-limiter-flexible'
import { createClient } from 'redis'
import { consumeRateLimit, getRateLimiterCacheKey } from '../../lib/rateLimiter'

const KEY_PREFIX = 'ratelimit:v1'

const failOpenLog = throttledLogger(30_000)

export interface RedisRateLimitStore {
  readonly isOpen: boolean
  eval: (script: string, options?: { keys?: string[]; arguments?: string[] }) => Promise<unknown>
  del: (keys: string | string[]) => Promise<number>
  scan: (cursor: string, options?: { MATCH?: string; COUNT?: number }) => Promise<{ cursor: string; keys: string[] }>
  close: () => Promise<unknown>
}

export class RedisRateLimiter implements RateLimitClient {
  private redis: RedisRateLimitStore
  private limiters = new Map<string, RateLimiterRedis>()

  constructor(redis: RedisRateLimitStore) {
    this.redis = redis
  }

  private getLimiter(config: RateLimitConfig): RateLimiterRedis {
    const cacheKey = getRateLimiterCacheKey(config)
    let limiter = this.limiters.get(cacheKey)
    if (!limiter) {
      limiter = new RateLimiterRedis({
        storeClient: this.redis,
        useRedisPackage: true,
        keyPrefix: `${KEY_PREFIX}:${config.name}`,
        points: config.maxRequests,
        duration: Math.max(1, Math.ceil(config.windowMs / 1000)),
      })
      this.limiters.set(cacheKey, limiter)
    }
    return limiter
  }

  async checkRateLimit(config: RateLimitConfig, key: string): Promise<RateLimitResult> {
    return consumeRateLimit(this.getLimiter(config), key, error => {
      failOpenLog('warn', `Rate limiter failed open due to Redis error: ${String(error)}`)
    })
  }

  async reset(config: RateLimitConfig, key: string) {
    try {
      await this.getLimiter(config).delete(key)
    } catch (error) {
      console.error('Redis rate limit reset error:', error)
    }
  }

  async clear() {
    this.limiters.clear()
    try {
      let cursor = '0'
      do {
        const { cursor: nextCursor, keys } = await this.redis.scan(cursor, {
          MATCH: `${KEY_PREFIX}:*`,
          COUNT: 100,
        })
        cursor = nextCursor
        if (keys.length > 0) {
          await this.redis.del(keys)
        }
      } while (cursor !== '0')
    } catch (error) {
      console.error('Redis rate limit clear error:', error)
    }
  }

  async disconnect() {
    if (this.redis.isOpen) {
      await this.redis.close()
    }
  }
}

export interface RedisRateLimiterOptions {
  url: string
}

export class RedisRateLimitProvider implements PluginProvider<RateLimitClient> {
  private client: RedisRateLimiter | null = null
  private clientInitPromise: Promise<RedisRateLimiter | null> | null = null
  private nextRetryAt = 0
  private options: RedisRateLimiterOptions
  private static readonly RETRY_BACKOFF_MS = 5_000

  constructor(options: RedisRateLimiterOptions) {
    this.options = options
  }

  private createRedisClient(): RedisClientType {
    return createClient({
      url: this.options.url,
      disableOfflineQueue: true,
      socket: {
        reconnectStrategy: () => 3_000,
      },
    })
  }

  private setupLifecycleHandlers(redis: RedisClientType): void {
    redis.on('ready', () => {
      this.nextRetryAt = 0
    })

    // "end" fires when the client is permanently closed
    redis.on('end', () => {
      this.client = null
      this.nextRetryAt = Date.now() + RedisRateLimitProvider.RETRY_BACKOFF_MS
    })

    redis.on('error', error => {
      console.error('Redis rate limiter client error:', error)
    })
  }

  private async initializeClient(): Promise<RedisRateLimiter | null> {
    const redis = this.createRedisClient()
    this.setupLifecycleHandlers(redis)

    try {
      // Test connection
      await redis.connect()
      await redis.ping()

      this.nextRetryAt = 0
      logger.info('Redis rate limiter connected successfully')
      return new RedisRateLimiter(redis)
    } catch (error) {
      this.nextRetryAt = Date.now() + RedisRateLimitProvider.RETRY_BACKOFF_MS
      redis.destroy()
      console.error('Failed to connect to Redis for rate limiting:', error)
      return null
    }
  }

  async getClient(): Promise<RateLimitClient | null> {
    if (this.client) {
      return this.client
    }

    if (this.clientInitPromise) {
      return this.clientInitPromise
    }

    if (this.nextRetryAt > Date.now()) {
      return null
    }

    const initPromise = this.initializeClient()
    this.clientInitPromise = initPromise

    try {
      const client = await initPromise
      this.client = client
      return client
    } finally {
      if (this.clientInitPromise === initPromise) {
        this.clientInitPromise = null
      }
    }
  }
}
