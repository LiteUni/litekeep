import type { SearchIndexClient } from '../search/search'
import type { AssetStore } from './assetdb'
import type { QueueClient } from './queueing'
import type { RateLimitClient } from './ratelimiting'
import type { VectorStoreClient } from './vector-store'
import logger from './logger'

export const PluginType = {
  AssetStore: 'assetstore',
  Search: 'search',
  Queue: 'queue',
  RateLimit: 'ratelimit',
  VectorStore: 'vectorstore',
} as const
export type PluginKind = (typeof PluginType)[keyof typeof PluginType]

interface PluginTypeMap {
  [PluginType.AssetStore]: AssetStore
  [PluginType.Search]: SearchIndexClient
  [PluginType.Queue]: QueueClient
  [PluginType.RateLimit]: RateLimitClient
  [PluginType.VectorStore]: VectorStoreClient
}

export interface TPlugin<T extends PluginKind> {
  type: T
  name: string
  provider: PluginProvider<PluginTypeMap[T]>
}

export interface PluginProvider<T> {
  getClient: () => Promise<T | null>
}

type ProviderMap = { [K in PluginKind]: TPlugin<K>[] }

const pluginProvidersKey = '__litekeep_plugins_providers__'

function createProviderMap(): ProviderMap {
  return {
    [PluginType.AssetStore]: [],
    [PluginType.Search]: [],
    [PluginType.Queue]: [],
    [PluginType.RateLimit]: [],
    [PluginType.VectorStore]: [],
  }
}

const globalPluginState = globalThis as typeof globalThis & {
  [pluginProvidersKey]?: ProviderMap
}

export class PluginManager {
  private static providers: ProviderMap = (globalPluginState[pluginProvidersKey] ??= createProviderMap())

  private static providersFor<T extends PluginKind>(type: T): TPlugin<T>[] {
    PluginManager.providers[type] ??= [] as ProviderMap[T]
    return PluginManager.providers[type]
  }

  static register<T extends PluginKind>(plugin: TPlugin<T>): void {
    const providers = PluginManager.providersFor(plugin.type)
    const existingProvider = providers.findIndex(p => p.name === plugin.name)
    if (existingProvider >= 0) {
      return
    }
    providers.push(plugin)
  }

  static async getClient<T extends PluginKind>(type: T): Promise<PluginTypeMap[T] | null> {
    const providers = PluginManager.providersFor(type)
    if (providers.length === 0) {
      return null
    }
    return providers[providers.length - 1].provider.getClient()
  }

  static isRegistered<T extends PluginKind>(type: T): boolean {
    return PluginManager.providersFor(type).length > 0
  }

  static getPluginName<T extends PluginKind>(type: T): string | null {
    const providers = PluginManager.providersFor(type)
    if (providers.length === 0) {
      return null
    }
    return providers[providers.length - 1].name
  }

  static logAllPlugins() {
    logger.info('Plugins (Last one wins):')
    for (const type of Object.values(PluginType)) {
      logger.info(`  ${type}:`)
      const plugins = PluginManager.providers[type]
      if (plugins.length === 0) {
        logger.info('    - None')
        continue
      }
      for (const plugin of plugins) {
        logger.info(`    - ${plugin.name}`)
      }
    }
  }
}
