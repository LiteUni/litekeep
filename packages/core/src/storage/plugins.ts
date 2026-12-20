import { PluginManager } from '@liteuni/litekeep-shared/plugins'

const pluginLoaderStateKey = '__litekeep_plugins_loader_state__'

interface PluginLoaderState {
  loaded: boolean
  promise: Promise<void> | null
}

const globalState = globalThis as typeof globalThis & {
  [pluginLoaderStateKey]?: PluginLoaderState
}

const pluginLoaderState: PluginLoaderState = (globalState[pluginLoaderStateKey] ??= {
  loaded: false,
  promise: null,
})

export async function loadAllPlugins(): Promise<void> {
  if (pluginLoaderState.loaded) {
    return
  }

  if (pluginLoaderState.promise) {
    return pluginLoaderState.promise
  }

  pluginLoaderState.promise = (async () => {
    await import('@liteuni/litekeep-plugins/assetstore-filesystem')
    await import('@liteuni/litekeep-plugins/assetstore-s3')

    await import('@liteuni/litekeep-plugins/queue-liteque')
    await import('@liteuni/litekeep-plugins/queue-restate')

    await import('@liteuni/litekeep-plugins/search-meilisearch')
    await import('@liteuni/litekeep-plugins/search-turbopuffer')
    await import('@liteuni/litekeep-plugins/vectorstore-meilisearch')
    await import('@liteuni/litekeep-plugins/vectorstore-turbopuffer')

    await import('@liteuni/litekeep-plugins/ratelimit-memory')
    await import('@liteuni/litekeep-plugins/ratelimit-redis')

    pluginLoaderState.loaded = true
    PluginManager.logAllPlugins()
  })()

  return pluginLoaderState.promise
}
