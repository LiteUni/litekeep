import type { ClientConfig } from '@liteuni/litekeep-shared/config'
import { clientConfig } from '@liteuni/litekeep-shared/config'

export const serverConfigService = {
  getClientConfig(): ClientConfig {
    return clientConfig
  },
}
