import type { ClientConfig, LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { buildClientConfig, getServerConfig } from '@liteuni/litekeep-shared/config'

export const serverConfigService = {
  getClientConfig(env?: LitekeepEnv): ClientConfig {
    return buildClientConfig(getServerConfig(env))
  },
}
