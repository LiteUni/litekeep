import type { CliConnection } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import type { CliRuntimeDeps } from './context.ts'
import { MAX_NUM_BOOKMARKS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/bookmarks'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { ensureOk, requireData } from '../client/client.ts'
import { createProgressReporter, printErrorMessageWithReason, printStatusMessage } from '../display/output.ts'
import { confirmPrompt, failWithError, resolveRuntimeConnection } from './context.ts'

async function deleteCollection<T extends { id: string }>(opts: {
  items: T[]
  label: string
  terminal: CliTerminal
  remove: (id: string) => Promise<void>
  onProgress: (deleted: number, total: number) => void
}): Promise<number> {
  let deleted = 0
  for (const item of opts.items) {
    try {
      await opts.remove(item.id)
      deleted += 1
      opts.onProgress(deleted, opts.items.length)
    } catch (error) {
      printErrorMessageWithReason(opts.terminal, `Failed deleting ${opts.label} "${item.id}"`, error)
    }
  }
  return deleted
}

async function wipeBookmarks(
  conn: CliConnection,
  terminal: CliTerminal,
  pageSize: number,
  total: number | undefined,
  onProgress: (deleted: number, total?: number) => void,
): Promise<number> {
  let cursor: string | undefined
  let deleted = 0

  while (true) {
    const resp = requireData(
      await conn.api.GET('/bookmarks', {
        params: { query: { limit: pageSize, cursor, includeContent: false } },
      }),
    )

    for (const bookmark of resp.bookmarks) {
      try {
        ensureOk(
          await conn.api.DELETE('/bookmarks/{bookmarkId}', {
            params: { path: { bookmarkId: bookmark.id } },
          }),
        )
        deleted += 1
        onProgress(deleted, total)
      } catch (error) {
        printErrorMessageWithReason(terminal, `Failed deleting bookmark "${bookmark.id}"`, error)
      }
    }

    if (resp.nextCursor === null) {
      break
    }
    cursor = resp.nextCursor
    onProgress(deleted, total)
  }

  return deleted
}

function sortListsDeepestFirst<T extends { id: string; parentId?: string | null }>(lists: T[]): T[] {
  const depthCache = new Map<string, number>()
  const byId = new Map(lists.map(l => [l.id, l]))

  const getDepth = (id: string): number => {
    const cached = depthCache.get(id)
    if (cached !== undefined) {
      return cached
    }

    let depth = 0
    let current = byId.get(id)
    const visited = new Set<string>()
    while (current?.parentId !== null && current?.parentId !== undefined) {
      if (visited.has(current.parentId)) {
        break
      }
      visited.add(current.parentId)
      depth += 1
      current = byId.get(current.parentId)
    }
    depthCache.set(id, depth)
    return depth
  }

  return lists.toSorted((a, b) => getDepth(b.id) - getDepth(a.id))
}

export function createWipeCommand(deps: CliRuntimeDeps = {}) {
  return command('wipe', {
    description: 'Permanently delete all user data on the server',
    flags: {
      yes: {
        short: 'y',
        type: Boolean,
        default: false,
        description: 'Skip confirmation prompt',
      },
      excludeLists: {
        type: Boolean,
        default: false,
        description: 'Exclude lists from deletion',
      },
      excludeAiPrompts: {
        type: Boolean,
        default: false,
        description: 'Exclude AI prompts from deletion',
      },
      excludeRules: {
        type: Boolean,
        default: false,
        description: 'Exclude rules from deletion',
      },
      excludeFeeds: {
        type: Boolean,
        default: false,
        description: 'Exclude RSS feeds from deletion',
      },
      excludeWebhooks: {
        type: Boolean,
        default: false,
        description: 'Exclude webhooks from deletion',
      },
      excludeBookmarks: {
        type: Boolean,
        default: false,
        description: 'Exclude bookmarks from deletion',
      },
      excludeTags: {
        type: Boolean,
        default: false,
        description: 'Exclude unused tags cleanup from deletion',
      },
      excludeUserSettings: {
        type: Boolean,
        default: false,
        description: 'Exclude user settings (no-op)',
      },
      batchSize: {
        type: Types.Integer({ min: 1, max: MAX_NUM_BOOKMARKS_PER_PAGE }),
        default: 50,
        description: `Number of bookmarks per page (max ${MAX_NUM_BOOKMARKS_PER_PAGE})`,
      },
    },
    run: async ctx => {
      const progress = createProgressReporter(ctx.terminal)

      try {
        const { conn } = resolveRuntimeConnection(ctx, deps)

        if (!ctx.flags.yes) {
          const accepted = await confirmPrompt(
            `WARNING: This will permanently delete selected data in your account at "${conn.serverAddr}". Proceed? (yes/no): `,
            ctx.terminal,
            deps,
            'Wipe aborted by user',
          )
          if (!accepted) {
            return
          }
        }

        ctx.terminal.stdout('')
        ctx.terminal.stdout(chalk.bold('LiteKeep Wipe'))
        ctx.terminal.stdout(`${chalk.gray('Target:')} ${conn.serverAddr}`)
        ctx.terminal.stdout('')

        let totalBookmarks: number | undefined
        try {
          const stats = requireData(await conn.api.GET('/users/me/stats'))
          totalBookmarks = stats.numBookmarks
        } catch {
          // Proceed without progress total if stats cannot be fetched
        }

        const runStep = async (title: string, action: () => Promise<string>) => {
          progress.start(title)
          const startedAt = Date.now()
          const summary = await action()
          progress.done()
          progress.endSuccess(`${summary} in ${Math.round((Date.now() - startedAt) / 1000)}s`)
        }

        if (!ctx.flags.excludeRules) {
          await runStep('Deleting rule engine rules', async () => {
            const { rules } = requireData(await conn.api.GET('/rules'))
            const count = await deleteCollection({
              items: rules,
              label: 'rule',
              terminal: ctx.terminal,
              remove: async ruleId => {
                ensureOk(await conn.api.DELETE('/rules/{ruleId}', { params: { path: { ruleId } } }))
              },
              onProgress: (d, t) => progress.update('Rules', d, t),
            })
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeFeeds) {
          await runStep('Deleting feeds', async () => {
            const { feeds } = requireData(await conn.api.GET('/feeds'))
            const count = await deleteCollection({
              items: feeds,
              label: 'feed',
              terminal: ctx.terminal,
              remove: async feedId => {
                ensureOk(await conn.api.DELETE('/feeds/{feedId}', { params: { path: { feedId } } }))
              },
              onProgress: (d, t) => progress.update('Feeds', d, t),
            })
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeWebhooks) {
          await runStep('Deleting webhooks', async () => {
            const { webhooks } = requireData(await conn.api.GET('/webhooks'))
            const count = await deleteCollection({
              items: webhooks,
              label: 'webhook',
              terminal: ctx.terminal,
              remove: async webhookId => {
                ensureOk(await conn.api.DELETE('/webhooks/{webhookId}', { params: { path: { webhookId } } }))
              },
              onProgress: (d, t) => progress.update('Webhooks', d, t),
            })
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeAiPrompts) {
          await runStep('Deleting AI prompts', async () => {
            const { prompts } = requireData(await conn.api.GET('/prompts'))
            const count = await deleteCollection({
              items: prompts,
              label: 'prompt',
              terminal: ctx.terminal,
              remove: async promptId => {
                ensureOk(await conn.api.DELETE('/prompts/{promptId}', { params: { path: { promptId } } }))
              },
              onProgress: (d, t) => progress.update('Prompts', d, t),
            })
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeBookmarks) {
          await runStep('Deleting bookmarks', async () => {
            const count = await wipeBookmarks(conn, ctx.terminal, ctx.flags.batchSize, totalBookmarks, (d, t) =>
              progress.update('Bookmarks', d, t),
            )
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeLists) {
          await runStep('Deleting lists', async () => {
            const { lists } = requireData(await conn.api.GET('/lists'))
            const count = await deleteCollection({
              items: sortListsDeepestFirst(lists),
              label: 'list',
              terminal: ctx.terminal,
              remove: async listId => {
                ensureOk(await conn.api.DELETE('/lists/{listId}', { params: { path: { listId } } }))
              },
              onProgress: (d, t) => progress.update('Lists', d, t),
            })
            return `${count} deleted`
          })
        }

        if (!ctx.flags.excludeTags) {
          await runStep('Deleting unused tags', async () => {
            const { deletedTags } = requireData(await conn.api.DELETE('/tags/unused'))
            return `${deletedTags} deleted`
          })
        }

        printStatusMessage(ctx.terminal, true, 'Wipe completed successfully')
      } catch (error) {
        progress.endFail()
        failWithError(ctx, 'Wipe failed', error)
      }
    },
  })
}
