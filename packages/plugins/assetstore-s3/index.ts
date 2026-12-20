import type { AssetStore } from '@liteuni/litekeep-shared/assetdb'
import type { PluginProvider } from '@liteuni/litekeep-shared/plugins'
import serverConfig from '@liteuni/litekeep-shared/config'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'

interface S3AssetStoreOptions {
  region?: string
  endpoint: string
  forcePathStyle: boolean
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

export class S3AssetStoreProvider implements PluginProvider<AssetStore> {
  private clientPromise: Promise<AssetStore> | null = null
  private readonly options: S3AssetStoreOptions

  constructor(options: S3AssetStoreOptions) {
    this.options = options
  }

  async getClient(): Promise<AssetStore> {
    this.clientPromise ??= Promise.all([import('@aws-sdk/client-s3'), import('./src')]).then(
      ([{ S3Client }, { S3AssetStore }]) => {
        const s3Client = new S3Client({
          region: this.options.region,
          endpoint: this.options.endpoint,
          forcePathStyle: this.options.forcePathStyle,
          credentials: {
            accessKeyId: this.options.accessKeyId,
            secretAccessKey: this.options.secretAccessKey,
          },
        })
        return new S3AssetStore(s3Client, this.options.bucket)
      },
    )
    return this.clientPromise
  }
}

const config = serverConfig.assetStore
if (config.type === 's3') {
  if (config.s3.bucket === undefined || config.s3.bucket === '') {
    throw new Error('ASSET_STORE_S3_BUCKET is required when using S3 asset store')
  }
  if (
    config.s3.accessKeyId === undefined ||
    config.s3.accessKeyId === '' ||
    config.s3.secretAccessKey === undefined ||
    config.s3.secretAccessKey === ''
  ) {
    throw new Error(
      'ASSET_STORE_S3_ACCESS_KEY_ID and ASSET_STORE_S3_SECRET_ACCESS_KEY are required when using S3 asset store',
    )
  }

  PluginManager.register({
    type: PluginType.AssetStore,
    name: 'S3',
    provider: new S3AssetStoreProvider({
      region: config.s3.region,
      endpoint: config.s3.endpoint!,
      forcePathStyle: config.s3.forcePathStyle,
      bucket: config.s3.bucket,
      accessKeyId: config.s3.accessKeyId,
      secretAccessKey: config.s3.secretAccessKey,
    }),
  })
}
