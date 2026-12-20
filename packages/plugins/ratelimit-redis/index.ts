// Auto-register the RateLimit plugin when this package is imported
import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import type { RateLimitClient } from '@liteuni/litekeep-shared/ratelimiting'
import serverConfig from '@liteuni/litekeep-shared/config'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'

interface RedisRateLimiterOptions {
  url: string
}

class RedisRateLimitProvider implements PluginProvider<RateLimitClient> {
  private provider: PluginProvider<RateLimitClient> | null = null
  private readonly options: RedisRateLimiterOptions

  constructor(options: RedisRateLimiterOptions) {
    this.options = options
  }

  async getClient(): Promise<RateLimitClient | null> {
    const { RedisRateLimitProvider: RedisRateLimitProviderImpl } = await import('./src')
    if (!this.provider) {
      this.provider = new RedisRateLimitProviderImpl(this.options)
    }
    return this.provider.getClient()
  }
}

if (serverConfig.redis?.url !== undefined && serverConfig.redis.url !== '') {
  PluginManager.register({
    type: PluginType.RateLimit,
    name: 'Redis Rate Limiter',
    provider: new RedisRateLimitProvider({
      url: serverConfig.redis.url,
    }),
  })
}
