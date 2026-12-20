import type { CliConnection } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import type { CliRuntimeDeps } from './context.ts'
import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { MAX_NUM_BOOKMARKS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { MAX_NUM_TAGS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/tags'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { downloadAsset, paginateCursor, requireData } from '../client/client.ts'
import { createProgressReporter, printErrorMessageWithReason, printStatusMessage } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'

interface DumpManifest {
  version: number
  exportedAt: string
  server: string
  user: {
    id: string
    email: string | null | undefined
    name: string | null | undefined
  }
  counts: {
    bookmarks: number
    assets: number
    lists: number
    tags: number
    rules: number
    feeds: number
    webhooks: number
    prompts: number
  }
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8')
}

async function writeJsonl(filePath: string, items: AsyncIterable<unknown>): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const handle = await fs.open(filePath, 'w')
  try {
    for await (const item of items) {
      await handle.write(`${JSON.stringify(item)}\n`)
    }
  } finally {
    await handle.close()
  }
}

async function createTarGz(srcDir: string, outFile: string): Promise<void> {
  await fs.mkdir(path.dirname(outFile), { recursive: true })
  await new Promise<void>((resolve, reject) => {
    const tar = spawn('tar', ['-czf', outFile, '-C', srcDir, '.'], { stdio: 'inherit' })
    tar.on('error', reject)
    tar.on('close', code => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`tar exited with code ${code}`))
      }
    })
  })
}

async function collectManualListMembership(
  conn: CliConnection,
  lists: LitekeepApiSchemas['List'][],
  onProgress: (processed: number, total: number) => void,
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>()
  let processed = 0

  for (const list of lists) {
    if (list.type !== 'manual') {
      processed += 1
      onProgress(processed, lists.length)
      continue
    }

    const { items } = await paginateCursor({
      all: true,
      fetchPage: async cursor => {
        const resp = requireData(
          await conn.api.GET('/bookmarks', {
            params: {
              query: {
                listId: list.id,
                limit: MAX_NUM_BOOKMARKS_PER_PAGE,
                cursor,
                includeContent: false,
              },
            },
          }),
        )
        return { items: resp.bookmarks.map(b => b.id), nextCursor: resp.nextCursor }
      },
    })
    result.set(list.id, items)
    processed += 1
    onProgress(processed, lists.length)
  }

  return result
}

async function exportBookmarksDump(
  conn: CliConnection,
  workRoot: string,
  opts: { excludeLinkContent: boolean; batchSize: number },
  progress: ReturnType<typeof createProgressReporter>,
): Promise<number> {
  progress.start('Exporting bookmarks (metadata/content)')
  let bookmarksExported = 0

  const bookmarkIterator = async function* () {
    let cursor: string | undefined
    while (true) {
      const resp = requireData(
        await conn.api.GET('/bookmarks', {
          params: {
            query: {
              includeContent: !opts.excludeLinkContent,
              limit: opts.batchSize,
              cursor,
            },
          },
        }),
      )
      for (const bookmark of resp.bookmarks) {
        yield bookmark
        bookmarksExported += 1
        progress.update('Bookmarks', bookmarksExported)
      }
      if (resp.nextCursor === null) {
        break
      }
      cursor = resp.nextCursor
    }
  }

  await writeJsonl(path.join(workRoot, 'bookmarks', 'index.jsonl'), bookmarkIterator())
  progress.done()
  progress.endSuccess()
  return bookmarksExported
}

async function exportAssetsDump(
  conn: CliConnection,
  terminal: CliTerminal,
  workRoot: string,
  progress: ReturnType<typeof createProgressReporter>,
): Promise<number> {
  progress.start('Exporting assets (binary files)')
  const assetsDir = path.join(workRoot, 'assets', 'files')
  await fs.mkdir(assetsDir, { recursive: true })
  const assetsIndex: Array<{
    id: string
    assetType: string
    size: number
    contentType: string | null
    fileName: string | null
    bookmarkId: string | null
    filePath: string
  }> = []

  let assetCursor: string | undefined
  let downloaded = 0
  let totalAssets: number | undefined

  while (true) {
    const resp = requireData(
      await conn.api.GET('/assets', {
        params: { query: { limit: 50, cursor: assetCursor } },
      }),
    )
    totalAssets ??= resp.totalCount

    for (const asset of resp.assets) {
      const relPath = path.join('assets', 'files', asset.id)
      const absPath = path.join(workRoot, relPath)
      try {
        const assetResponse = await downloadAsset(conn, asset.id)
        const bytes = Buffer.from(await assetResponse.arrayBuffer())
        await fs.mkdir(path.dirname(absPath), { recursive: true })
        await fs.writeFile(absPath, bytes)
        assetsIndex.push({
          id: asset.id,
          assetType: asset.assetType,
          size: asset.size,
          contentType: asset.contentType,
          fileName: asset.fileName,
          bookmarkId: asset.bookmarkId,
          filePath: relPath.replace(/\\/g, '/'),
        })
        downloaded += 1
        progress.update('Assets', downloaded, totalAssets)
      } catch (error) {
        printErrorMessageWithReason(terminal, `Failed to download asset "${asset.id}"`, error)
      }
    }

    if (resp.nextCursor === null) {
      break
    }
    assetCursor = resp.nextCursor
  }

  progress.done()
  await writeJson(path.join(workRoot, 'assets', 'index.json'), assetsIndex)
  progress.endSuccess()
  return downloaded
}

async function runDumpPipeline(
  conn: CliConnection,
  terminal: CliTerminal,
  workRoot: string,
  outFile: string,
  flags: {
    excludeUserSettings: boolean
    excludeLists: boolean
    excludeTags: boolean
    excludeRules: boolean
    excludeFeeds: boolean
    excludeAiPrompts: boolean
    excludeWebhooks: boolean
    excludeBookmarks: boolean
    excludeLinkContent: boolean
    excludeAssets: boolean
    batchSize: number
  },
  progress: ReturnType<typeof createProgressReporter>,
): Promise<void> {
  const whoami = requireData(await conn.api.GET('/users/me'))
  const manifest: DumpManifest = {
    version: 1,
    exportedAt: new Date().toISOString(),
    server: conn.serverAddr,
    user: { id: whoami.id, email: whoami.email, name: whoami.name },
    counts: { bookmarks: 0, assets: 0, lists: 0, tags: 0, rules: 0, feeds: 0, webhooks: 0, prompts: 0 },
  }

  if (!flags.excludeUserSettings) {
    progress.start('Exporting user settings')
    const settings = requireData(await conn.api.GET('/users/me/settings'))
    await writeJson(path.join(workRoot, 'users', 'settings.json'), settings)
    progress.endSuccess()
  }

  let lists: LitekeepApiSchemas['List'][] | undefined
  if (!flags.excludeLists) {
    progress.start('Exporting lists')
    const listsResp = requireData(await conn.api.GET('/lists'))
    lists = listsResp.lists
    await writeJson(path.join(workRoot, 'lists', 'index.json'), lists)
    manifest.counts.lists = lists.length
    progress.endSuccess()
  }

  if (!flags.excludeTags) {
    progress.start('Exporting tags')
    const { items: allTags } = await paginateCursor({
      all: true,
      fetchPage: async cursor => {
        const resp = requireData(
          await conn.api.GET('/tags', {
            params: { query: { limit: MAX_NUM_TAGS_PER_PAGE, cursor } },
          }),
        )
        return { items: resp.tags, nextCursor: resp.nextCursor }
      },
    })
    await writeJson(path.join(workRoot, 'tags', 'index.json'), allTags)
    manifest.counts.tags = allTags.length
    progress.endSuccess()
  }

  const simpleExports: Array<{
    skip: boolean
    title: string
    outRel: string
    countKey: 'rules' | 'feeds' | 'prompts' | 'webhooks'
    fetchItems: () => Promise<unknown[]>
  }> = [
    {
      skip: flags.excludeRules,
      title: 'Exporting rules',
      outRel: path.join('rules', 'index.json'),
      countKey: 'rules',
      fetchItems: async () => requireData(await conn.api.GET('/rules')).rules,
    },
    {
      skip: flags.excludeFeeds,
      title: 'Exporting feeds',
      outRel: path.join('feeds', 'index.json'),
      countKey: 'feeds',
      fetchItems: async () => requireData(await conn.api.GET('/feeds')).feeds,
    },
    {
      skip: flags.excludeAiPrompts,
      title: 'Exporting AI prompts',
      outRel: path.join('prompts', 'index.json'),
      countKey: 'prompts',
      fetchItems: async () => requireData(await conn.api.GET('/prompts')).prompts,
    },
    {
      skip: flags.excludeWebhooks,
      title: 'Exporting webhooks',
      outRel: path.join('webhooks', 'index.json'),
      countKey: 'webhooks',
      fetchItems: async () => requireData(await conn.api.GET('/webhooks')).webhooks,
    },
  ]

  for (const item of simpleExports) {
    if (item.skip) {
      continue
    }
    progress.start(item.title)
    const records = await item.fetchItems()
    await writeJson(path.join(workRoot, item.outRel), records)
    manifest.counts[item.countKey] = records.length
    progress.endSuccess()
  }

  if (!flags.excludeBookmarks) {
    manifest.counts.bookmarks = await exportBookmarksDump(conn, workRoot, flags, progress)
  }

  if (!flags.excludeLists && !flags.excludeBookmarks && lists !== undefined) {
    progress.start('Exporting list membership')
    const membership = await collectManualListMembership(conn, lists, (processed, total) => {
      progress.update('Lists scanned', processed, total)
    })
    progress.done()
    await writeJson(path.join(workRoot, 'lists', 'membership.json'), Object.fromEntries(membership.entries()))
    progress.endSuccess()
  }

  if (!flags.excludeAssets) {
    manifest.counts.assets = await exportAssetsDump(conn, terminal, workRoot, progress)
  }

  progress.start('Writing manifest')
  await writeJson(path.join(workRoot, 'manifest.json'), manifest)
  progress.endSuccess()

  progress.start('Creating archive')
  await createTarGz(workRoot, outFile)
  progress.endSuccess()
}

export function createDumpCommand(deps: CliRuntimeDeps = {}) {
  return command('dump', {
    description: 'Dump all account data and assets into a tar.gz archive',
    flags: {
      output: {
        type: Types.String(),
        description: 'Output archive path (.tar.gz)',
      },
      excludeAssets: {
        type: Boolean,
        default: false,
        description: 'Exclude assets (binary files)',
      },
      excludeBookmarks: {
        type: Boolean,
        default: false,
        description: 'Exclude bookmarks (metadata/content)',
      },
      excludeLists: {
        type: Boolean,
        default: false,
        description: 'Exclude lists and list membership',
      },
      excludeTags: {
        type: Boolean,
        default: false,
        description: 'Exclude tags',
      },
      excludeAiPrompts: {
        type: Boolean,
        default: false,
        description: 'Exclude AI prompts',
      },
      excludeRules: {
        type: Boolean,
        default: false,
        description: 'Exclude rule engine rules',
      },
      excludeFeeds: {
        type: Boolean,
        default: false,
        description: 'Exclude RSS feeds',
      },
      excludeWebhooks: {
        type: Boolean,
        default: false,
        description: 'Exclude webhooks',
      },
      excludeUserSettings: {
        type: Boolean,
        default: false,
        description: 'Exclude user settings',
      },
      excludeLinkContent: {
        type: Boolean,
        default: false,
        description: 'Exclude link content',
      },
      batchSize: {
        type: Types.Integer({ min: 1, max: MAX_NUM_BOOKMARKS_PER_PAGE }),
        default: 50,
        description: `Number of bookmarks per page (max ${MAX_NUM_BOOKMARKS_PER_PAGE})`,
      },
    },
    run: async ctx => {
      const progress = createProgressReporter(ctx.terminal)
      const workRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'litekeep-dump-'))

      try {
        const { conn } = resolveRuntimeConnection(ctx, deps)
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        const outFile = path.resolve(ctx.flags.output ?? `litekeep-dump-${stamp}.tar.gz`)

        ctx.terminal.stdout('')
        ctx.terminal.stdout(chalk.bold('LiteKeep Dump'))
        ctx.terminal.stdout(`${chalk.gray('From:')} ${conn.serverAddr}`)
        ctx.terminal.stdout(`${chalk.gray('To:  ')} ${outFile}`)
        ctx.terminal.stdout('')

        await runDumpPipeline(conn, ctx.terminal, workRoot, outFile, ctx.flags, progress)
        printStatusMessage(ctx.terminal, true, `Dump completed. File: ${outFile}`)
      } catch (error) {
        progress.endFail()
        failWithError(ctx, 'Dump failed', error)
      } finally {
        try {
          await fs.rm(workRoot, { recursive: true, force: true })
        } catch {
          // Best-effort temp cleanup
        }
      }
    },
  })
}
