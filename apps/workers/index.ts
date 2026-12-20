import process from 'node:process'
import { initEventLogger, shutdownEventLogger } from '@liteuni/litekeep-core/events'
import { initTracing, shutdownTracing } from '@liteuni/litekeep-core/tracing'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { shutdownPromise } from './exit'
import { buildServer } from './server'
import 'dotenv/config'

let backupSchedulingWorker: typeof import('./workers/backupWorker').BackupSchedulingWorker | undefined
let feedRefreshingWorker: typeof import('./workers/feedWorker').FeedRefreshingWorker | undefined

const workerBuilders = {
  crawler: async () => {
    const [{ LinkCrawlerQueue }, { CrawlerWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/crawlerWorker'),
    ])
    await LinkCrawlerQueue.ensureInit()
    return CrawlerWorker.build(LinkCrawlerQueue)
  },
  lowPriorityCrawler: async () => {
    const [{ LowPriorityCrawlerQueue }, { CrawlerWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/crawlerWorker'),
    ])
    await LowPriorityCrawlerQueue.ensureInit()
    return CrawlerWorker.build(LowPriorityCrawlerQueue)
  },
  embeddings: async () => {
    const [{ EmbeddingsQueue }, { EmbeddingsWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/embeddingsWorker'),
    ])
    await EmbeddingsQueue.ensureInit()
    return EmbeddingsWorker.build()
  },
  inference: async () => {
    const [{ OpenAIQueue }, { OpenAiWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/inference/inferenceWorker'),
    ])
    await OpenAIQueue.ensureInit()
    return OpenAiWorker.build()
  },
  search: async () => {
    const [{ SearchIndexingQueue }, { SearchIndexingWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/searchWorker'),
    ])
    await SearchIndexingQueue.ensureInit()
    return SearchIndexingWorker.build()
  },
  adminMaintenance: async () => {
    const [{ AdminMaintenanceQueue }, { AdminMaintenanceWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/adminMaintenanceWorker'),
    ])
    await AdminMaintenanceQueue.ensureInit()
    return AdminMaintenanceWorker.build()
  },
  video: async () => {
    const [{ VideoWorkerQueue }, { VideoWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/videoWorker'),
    ])
    await VideoWorkerQueue.ensureInit()
    return VideoWorker.build()
  },
  feed: async () => {
    const [{ FeedQueue }, { FeedRefreshingWorker, FeedWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/feedWorker'),
    ])
    feedRefreshingWorker = FeedRefreshingWorker
    await FeedQueue.ensureInit()
    return FeedWorker.build()
  },
  assetPreprocessing: async () => {
    const [{ AssetPreprocessingQueue }, { AssetPreprocessingWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/assetPreprocessingWorker'),
    ])
    await AssetPreprocessingQueue.ensureInit()
    return AssetPreprocessingWorker.build()
  },
  webhook: async () => {
    const [{ WebhookQueue }, { WebhookWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/webhookWorker'),
    ])
    await WebhookQueue.ensureInit()
    return WebhookWorker.build()
  },
  ruleEngine: async () => {
    const [{ RuleEngineQueue }, { RuleEngineWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/ruleEngineWorker'),
    ])
    await RuleEngineQueue.ensureInit()
    return RuleEngineWorker.build()
  },
  backup: async () => {
    const [{ BackupQueue }, { BackupSchedulingWorker, BackupWorker }] = await Promise.all([
      import('@liteuni/litekeep-core'),
      import('./workers/backupWorker'),
    ])
    backupSchedulingWorker = BackupSchedulingWorker
    await BackupQueue.ensureInit()
    return BackupWorker.build()
  },
} as const

async function buildImportWorker() {
  const { ImportWorker } = await import('./workers/importWorker')
  return new ImportWorker()
}

type WorkerName = keyof typeof workerBuilders | 'import'
const enabledWorkers = new Set(serverConfig.workers.enabledWorkers)
const disabledWorkers = new Set(serverConfig.workers.disabledWorkers)

function isWorkerEnabled(name: WorkerName) {
  if (enabledWorkers.size > 0 && !enabledWorkers.has(name)) {
    return false
  }
  if (disabledWorkers.has(name)) {
    return false
  }
  return true
}

/**
 * Runs the worker as a stateless remote sandbox (SANDBOX_REMOTE_SERVER_ENABLED):
 * no queues, database or asset store, just the HTTP API that other workers
 * (configured with SANDBOX_REMOTE_URL) hand their untrusted work to: the
 * crawling, the video downloads, the asset preprocessing and the feed fetching.
 */
async function runAsSandbox(token: string) {
  const { localCrawler } = await import('./workers/crawler/localCrawler')
  const { buildSandboxRoutes } = await import('./workers/sandbox/server')
  const { SANDBOX_BASE_PATH } = await import('./workers/sandbox/protocol')

  await initTracing('workers')
  await initEventLogger('workers')
  logger.info(`Workers version: ${serverConfig.serverVersion ?? 'not set'}`)
  logger.info('Starting as a stateless remote sandbox ...')
  await localCrawler.init()

  const httpServer = buildServer({
    [SANDBOX_BASE_PATH]: buildSandboxRoutes(token),
  })

  let exitCode = 0
  await Promise.race([
    httpServer.serve().catch((err: unknown) => {
      exitCode = 1
      logger.error(
        `The remote sandbox server failed, shutting down: ${err instanceof Error ? err.message : String(err)}`,
      )
    }),
    shutdownPromise,
  ])

  logger.info('Shutting down the remote sandbox ...')
  await httpServer.stop()
  await shutdownEventLogger()
  await shutdownTracing()
  process.exit(exitCode)
}

async function main() {
  const { serverEnabled, token } = serverConfig.sandbox
  if (serverEnabled && token !== undefined && token.length > 0) {
    return runAsSandbox(token)
  }

  const { loadAllPlugins, prepareQueue, startQueue } = await import('@liteuni/litekeep-core')
  await loadAllPlugins()
  await initTracing('workers')
  await initEventLogger('workers')
  logger.info(`Workers version: ${serverConfig.serverVersion ?? 'not set'}`)
  await prepareQueue()

  const httpServer = buildServer()

  const workers = await Promise.all(
    Object.entries(workerBuilders)
      .filter(([name]) => isWorkerEnabled(name as WorkerName))
      .map(async ([name, builder]) => ({
        name: name as WorkerName,
        worker: await builder(),
      })),
  )

  await startQueue()

  if (workers.some(w => w.name === 'feed')) {
    await feedRefreshingWorker?.start()
  }

  if (workers.some(w => w.name === 'backup')) {
    await backupSchedulingWorker?.start()
  }

  // Start import polling worker
  let importWorker = null
  let importWorkerPromise: Promise<void> | null = null
  if (isWorkerEnabled('import')) {
    importWorker = await buildImportWorker()
    importWorkerPromise = importWorker.start()
  }

  let exitCode = 0
  await Promise.race([
    Promise.all([
      ...workers.map(async ({ worker }) => worker.run()),
      httpServer.serve(),
      ...(importWorkerPromise ? [importWorkerPromise] : []),
    ]).catch((err: unknown) => {
      exitCode = 1
      logger.error(`One of the workers failed, shutting down: ${err instanceof Error ? err.message : String(err)}`)
    }),
    shutdownPromise,
  ])

  logger.info(`Shutting down ${workers.map(w => w.name).join(', ')} workers ...`)

  if (workers.some(w => w.name === 'feed')) {
    await feedRefreshingWorker?.stop()
  }
  if (workers.some(w => w.name === 'backup')) {
    await backupSchedulingWorker?.stop()
  }
  if (importWorker) {
    importWorker.stop()
  }
  for (const { worker } of workers) {
    worker.stop()
  }
  await httpServer.stop()
  await shutdownEventLogger()
  await shutdownTracing()
  process.exit(exitCode)
}

void main()
