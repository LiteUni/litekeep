import type { AssetStore } from '@liteuni/litekeep-shared/assetdb'
import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import serverConfig from '@liteuni/litekeep-shared/config'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'

export class FileSystemAssetStoreProvider implements PluginProvider<AssetStore> {
  private clientPromise: Promise<AssetStore> | null = null

  async getClient(): Promise<AssetStore> {
    this.clientPromise ??= import('./src').then(
      ({ LocalFileSystemAssetStore }) => new LocalFileSystemAssetStore(serverConfig.assetsDir),
    )
    return this.clientPromise
  }
}

PluginManager.register({
  type: PluginType.AssetStore,
  name: 'Filesystem',
  provider: new FileSystemAssetStoreProvider(),
})
