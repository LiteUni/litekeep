// Auto-register the Restate queue provider when this package is imported
import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import type { QueueClient } from '@liteuni/litekeep-shared/queueing'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'
import { envConfig } from './src/env'

export class RestateQueueProvider implements PluginProvider<QueueClient> {
  private client: QueueClient | null = null

  static isConfigured(): boolean {
    return envConfig.RESTATE_LISTEN_PORT !== undefined
  }

  async getClient(): Promise<QueueClient | null> {
    const { RestateQueueClient } = await import('./src')
    if (!this.client) {
      const client = new RestateQueueClient()
      this.client = client
    }
    return this.client
  }
}

if (RestateQueueProvider.isConfigured()) {
  PluginManager.register({
    type: PluginType.Queue,
    name: 'Restate',
    provider: new RestateQueueProvider(),
  })
}
