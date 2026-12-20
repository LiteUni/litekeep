import type { WebClientConfig } from '@/api'
import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createSignal, onSettled, useContext } from 'solid-js'
import { authApi, configApi } from '@/api'

const DEFAULT_CLIENT_CONFIG: WebClientConfig = {
  publicUrl: '',
  publicApiUrl: '',
  auth: {
    disableSignups: false,
    disablePasswordAuth: false,
    oauthAutoRedirect: false,
  },
  inference: {
    isConfigured: false,
    inferredTagLang: 'english',
    enableAutoTagging: false,
    enableAutoSummarization: false,
  },
  chat: {
    enabled: false,
  },
  search: {
    semanticSearchEnabled: false,
    warmOnFocus: false,
  },
  crawler: {
    videoDownloadOnDemand: false,
  },
  legal: {},
  problemReports: {
    enabled: false,
  },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

export interface ClientConfigContextValue {
  config: Accessor<WebClientConfig>
  isLoading: Accessor<boolean>
  refresh: () => Promise<void>
}

const ClientConfigContext = createContext<ClientConfigContextValue>()

export function ClientConfigProvider(props: { initialConfig?: WebClientConfig; children: JSX.Element }): JSX.Element {
  const [config, setConfig] = createSignal<WebClientConfig>(props.initialConfig ?? DEFAULT_CLIENT_CONFIG)
  const [isLoading, setIsLoading] = createSignal(props.initialConfig === undefined)

  async function refresh(): Promise<void> {
    setIsLoading(true)
    try {
      const next = await configApi.get()
      let oauthProviders = next.oauthProviders
      if (oauthProviders === undefined) {
        try {
          const providerRes = await authApi.getProviders()
          oauthProviders = providerRes.providers
        } catch {
          oauthProviders = []
        }
      }
      setConfig({
        ...DEFAULT_CLIENT_CONFIG,
        ...next,
        oauthProviders,
      })
    } catch {
      // Keep default/previous config if server config is unreachable
    } finally {
      setIsLoading(false)
    }
  }

  onSettled(() => {
    if (props.initialConfig === undefined) {
      void refresh()
    }
  })

  return <ClientConfigContext value={{ config, isLoading, refresh }}>{props.children}</ClientConfigContext>
}

export function useClientConfig(): ClientConfigContextValue {
  return useContext(ClientConfigContext)
}
