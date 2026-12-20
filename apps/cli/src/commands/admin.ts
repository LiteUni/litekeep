import type { CliConnection } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import type { CliRuntimeDeps, CommandContextLike } from './context.ts'
import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import { command, Types } from 'clerc'
import { getBorderCharacters, table } from 'table'
import { ensureOk, requireData } from '../client/client.ts'
import { formatBytes, printObject, printStatusMessage } from '../display/output.ts'
import { confirmPrompt, failWithError, resolveRuntimeConnection } from './context.ts'

function parseDuration(value: string): number {
  const match = /^(\d+(?:\.\d+)?)([smhdw])?$/.exec(value.trim().toLowerCase())
  if (!match) {
    throw new Error('duration must be a positive number of seconds or use s, m, h, d, or w (for example, 1h)')
  }

  const unitSeconds = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 24 * 60 * 60,
    w: 7 * 24 * 60 * 60,
  } as const
  const unit = match[2] as keyof typeof unitSeconds | undefined
  const duration = Number(match[1]) * (unit !== undefined ? unitSeconds[unit] : 1)
  if (!Number.isSafeInteger(duration) || duration <= 0) {
    throw new Error('duration must resolve to a positive whole number of seconds')
  }
  return duration
}

const modifiedWithinDescription = 'Only process bookmarks modified within this window (e.g. 30m, 1h, or 2d)'

function modifiedWithinSuffix(modifiedWithinSeconds?: number): string {
  return modifiedWithinSeconds === undefined ? '' : ` modified within the last ${modifiedWithinSeconds} seconds`
}

function drawOuterAndHeaderLines(lineIndex: number, rowCount: number): boolean {
  return lineIndex === 0 || lineIndex === 1 || lineIndex === rowCount
}

function buildDebugBasicRows(debugInfo: LitekeepApiSchemas['AdminBookmarkDebugInfo']): string[][] {
  const rows: string[][] = [
    ['Field', 'Value'],
    ['ID', debugInfo.id],
    ['Type', debugInfo.type],
    ['Source', debugInfo.source ?? 'N/A'],
    ['Owner User ID', debugInfo.userId],
    ['Created At', new Date(debugInfo.createdAt).toISOString()],
    ['Modified At', debugInfo.modifiedAt !== null ? new Date(debugInfo.modifiedAt).toISOString() : 'N/A'],
    ['Title', debugInfo.title ?? 'N/A'],
    ['Summary', debugInfo.summary ?? 'N/A'],
    ['Tagging Status', debugInfo.taggingStatus ?? 'N/A'],
    ['Summarization Status', debugInfo.summarizationStatus ?? 'N/A'],
    ['Embedding Status', debugInfo.embeddingStatus ?? 'N/A'],
  ]

  if (debugInfo.linkInfo !== null) {
    rows.push(
      ['URL', debugInfo.linkInfo.url],
      ['Crawl Status', debugInfo.linkInfo.crawlStatus],
      ['Crawl Status Code', debugInfo.linkInfo.crawlStatusCode?.toString() ?? 'N/A'],
      [
        'Crawled At',
        debugInfo.linkInfo.crawledAt !== null ? new Date(debugInfo.linkInfo.crawledAt).toISOString() : 'N/A',
      ],
      ['Has HTML Content', debugInfo.linkInfo.hasHtmlContent ? 'Yes' : 'No'],
      ['Has Content Asset', debugInfo.linkInfo.hasContentAsset ? 'Yes' : 'No'],
    )
  }

  if (debugInfo.textInfo !== null) {
    rows.push(
      ['Has Text', debugInfo.textInfo.hasText ? 'Yes' : 'No'],
      ['Source URL', debugInfo.textInfo.sourceUrl ?? 'N/A'],
    )
  }

  if (debugInfo.assetInfo !== null) {
    rows.push(
      ['Asset Type', debugInfo.assetInfo.assetType],
      ['Has Content', debugInfo.assetInfo.hasContent ? 'Yes' : 'No'],
      ['File Name', debugInfo.assetInfo.fileName ?? 'N/A'],
    )
  }

  return rows
}

function renderDebugInfoTables(terminal: CliTerminal, debugInfo: LitekeepApiSchemas['AdminBookmarkDebugInfo']): void {
  const tableOptions = {
    border: getBorderCharacters('ramac'),
    drawHorizontalLine: drawOuterAndHeaderLines,
  }

  terminal.stdout(table(buildDebugBasicRows(debugInfo), tableOptions))

  if (debugInfo.tags.length > 0) {
    terminal.stdout('Tags:')
    terminal.stdout(
      table([['Name', 'Attached By'], ...debugInfo.tags.map(tag => [tag.name, tag.attachedBy])], tableOptions),
    )
  }

  if (debugInfo.assets.length > 0) {
    terminal.stdout('Assets:')
    terminal.stdout(
      table(
        [
          ['Type', 'Size', 'URL'],
          ...debugInfo.assets.map(asset => [asset.assetType, formatBytes(asset.size), asset.url ?? 'N/A']),
        ],
        tableOptions,
      ),
    )
  }
}

async function runAdminAction(
  ctx: CommandContextLike,
  deps: CliRuntimeDeps,
  action: (conn: CliConnection) => Promise<{ data?: unknown; error?: unknown; response: Response }>,
  successMessage: string,
  errorMessage: string,
): Promise<void> {
  try {
    const { conn, json } = resolveRuntimeConnection(ctx, deps)
    const res = requireData(await action(conn))
    if (json) {
      printObject(ctx.terminal, res, true)
    } else {
      printStatusMessage(ctx.terminal, true, successMessage)
    }
  } catch (error) {
    failWithError(ctx, errorMessage, error)
  }
}

export function createAdminCommand(deps: CliRuntimeDeps = {}) {
  const usersListCmd = command('list', {
    description: 'List all users',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const [usersPayload, userStats] = await Promise.all([
          conn.api.GET('/admin/users').then(requireData),
          conn.api.GET('/admin/users/stats').then(requireData),
        ])
        const usersList = 'users' in usersPayload ? usersPayload.users : [usersPayload]

        if (json) {
          printObject(
            ctx.terminal,
            {
              users: usersList.map(u => ({
                ...u,
                numBookmarks: userStats[u.id]?.numBookmarks ?? 0,
                assetSizes: userStats[u.id]?.assetSizes ?? 0,
              })),
            },
            true,
          )
          return
        }

        const data: string[][] = [['Id', 'Name', 'Email', 'Num Bookmarks', 'Asset Sizes', 'Role']]
        for (const user of usersList) {
          const stats = userStats[user.id] ?? { numBookmarks: 0, assetSizes: 0 }
          const numBookmarksDisplay = `${stats.numBookmarks} / ${user.bookmarkQuota?.toString() ?? 'Unlimited'}`
          const assetSizesDisplay = `${formatBytes(stats.assetSizes)} / ${
            user.storageQuota !== null ? formatBytes(user.storageQuota) : 'Unlimited'
          }`
          data.push([user.id, user.name, user.email, numBookmarksDisplay, assetSizesDisplay, user.role ?? ''])
        }

        ctx.terminal.stdout(
          table(data, {
            border: getBorderCharacters('ramac'),
            drawHorizontalLine: drawOuterAndHeaderLines,
          }),
        )
      } catch (error) {
        failWithError(ctx, 'Failed to list all users', error)
      }
    },
  })

  const usersPurgeCmd = command('purge-over-quota <userId>', {
    description: "Delete a user's oldest bookmarks until they are within their bookmark quota",
    flags: {
      dryRun: {
        type: Boolean,
        default: false,
        description: 'Only show how many bookmarks would be deleted',
      },
      yes: {
        short: 'y',
        type: Boolean,
        default: false,
        description: 'Skip confirmation prompt',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const plan = requireData(
          await conn.api.POST('/admin/users/{userId}/purge-over-quota', {
            params: { path: { userId: ctx.args.userId } },
            body: { dryRun: true },
          }),
        )

        if (plan.numBookmarksToDelete === 0 || ctx.flags.dryRun) {
          if (json) {
            printObject(ctx.terminal, plan, true)
          } else {
            printStatusMessage(
              ctx.terminal,
              true,
              `User has ${plan.numBookmarks} bookmarks with a quota of ${plan.bookmarkQuota}. ${plan.numBookmarksToDelete} bookmarks would be deleted.`,
            )
          }
          return
        }

        if (!ctx.flags.yes) {
          const accepted = await confirmPrompt(
            `User has ${plan.numBookmarks} bookmarks with a quota of ${plan.bookmarkQuota}. This will permanently delete their ${plan.numBookmarksToDelete} oldest bookmarks. Proceed? (yes/no): `,
            ctx.terminal,
            deps,
            'Purge aborted by user',
          )
          if (!accepted) {
            return
          }
        }

        const result = requireData(
          await conn.api.POST('/admin/users/{userId}/purge-over-quota', {
            params: { path: { userId: ctx.args.userId } },
            body: {},
          }),
        )
        if (json) {
          printObject(ctx.terminal, result, true)
        } else {
          printStatusMessage(
            ctx.terminal,
            true,
            result.enqueued
              ? `Purge of ${result.numBookmarksToDelete} bookmarks queued`
              : 'User is already within their bookmark quota',
          )
        }
      } catch (error) {
        failWithError(ctx, 'Failed to purge bookmarks over quota', error)
      }
    },
  })

  const usersDeleteCmd = command('delete <user>', {
    description: 'Permanently delete a user and all of their data',
    flags: {
      yes: {
        short: 'y',
        type: Boolean,
        default: false,
        description: 'Skip confirmation prompt',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const idOrEmail = ctx.args.user
        const lookup = requireData(
          await conn.api.GET('/admin/users', {
            params: { query: idOrEmail.includes('@') ? { email: idOrEmail } : { id: idOrEmail } },
          }),
        )
        const user = 'users' in lookup ? lookup.users[0] : lookup
        if (user === undefined) {
          throw new Error(`User "${idOrEmail}" not found`)
        }

        if (!ctx.flags.yes) {
          const accepted = await confirmPrompt(
            `This will permanently delete user "${user.name}" (${user.email}) and all of their data. Proceed? (yes/no): `,
            ctx.terminal,
            deps,
            'Deletion aborted by user',
          )
          if (!accepted) {
            return
          }
        }

        ensureOk(
          await conn.api.DELETE('/admin/users/{userId}', {
            params: { path: { userId: user.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { id: user.id, deleted: true }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `User ${user.email} deleted`)
        }
      } catch (error) {
        failWithError(ctx, 'Failed to delete user', error)
      }
    },
  })

  const usersCmd = command('users', {
    description: 'User management commands',
    commands: [usersListCmd, usersPurgeCmd, usersDeleteCmd],
  })

  const debugBookmarkCmd = command('debug <bookmarkId>', {
    description: 'Get debug info for a bookmark',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const debugInfo = requireData(
          await conn.api.GET('/admin/bookmarks/{bookmarkId}/debug', {
            params: { path: { bookmarkId: ctx.args.bookmarkId } },
          }),
        )

        if (json) {
          printObject(ctx.terminal, debugInfo, true)
          return
        }

        renderDebugInfoTables(ctx.terminal, debugInfo)
      } catch (error) {
        failWithError(ctx, 'Failed to get bookmark debug info', error)
      }
    },
  })

  const bookmarkActionSpecs = [
    {
      name: 'recrawl',
      description: 'Trigger a recrawl for a link bookmark',
      successMessage: 'Recrawl queued successfully',
      errorMessage: 'Failed to queue recrawl',
      path: '/admin/bookmarks/{bookmarkId}/recrawl',
    },
    {
      name: 'reindex',
      description: 'Trigger a search reindex for a bookmark',
      successMessage: 'Reindex queued successfully',
      errorMessage: 'Failed to queue reindex',
      path: '/admin/bookmarks/{bookmarkId}/reindex',
    },
    {
      name: 'regenerate-embedding',
      description: 'Trigger embedding regeneration for a bookmark',
      successMessage: 'Embedding regeneration queued successfully',
      errorMessage: 'Failed to queue embedding regeneration',
      path: '/admin/bookmarks/{bookmarkId}/regenerate-embedding',
    },
    {
      name: 'retag',
      description: 'Trigger AI retagging for a bookmark',
      successMessage: 'Retag queued successfully',
      errorMessage: 'Failed to queue retag',
      path: '/admin/bookmarks/{bookmarkId}/retag',
    },
    {
      name: 'resummarize',
      description: 'Trigger AI resummarization for a bookmark',
      successMessage: 'Resummarize queued successfully',
      errorMessage: 'Failed to queue resummarize',
      path: '/admin/bookmarks/{bookmarkId}/resummarize',
    },
  ] as const

  const bookmarkActionCmds = bookmarkActionSpecs.map(spec =>
    command(`${spec.name} <bookmarkId>`, {
      description: spec.description,
      run: async ctx =>
        runAdminAction(
          ctx,
          deps,
          async conn => conn.api.POST(spec.path, { params: { path: { bookmarkId: ctx.args.bookmarkId } } }),
          spec.successMessage,
          spec.errorMessage,
        ),
    }),
  )

  const bookmarksCmd = command('bookmarks', {
    description: 'Admin bookmark management commands',
    commands: [debugBookmarkCmd, ...bookmarkActionCmds],
  })

  const jobsStatsCmd = command('stats', {
    description: 'Show background job queue statistics',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const stats = requireData(await conn.api.GET('/admin/jobs/stats'))

        if (json) {
          printObject(ctx.terminal, stats, true)
          return
        }

        const data: string[][] = [
          ['Queue', 'Queued', 'Unprocessed', 'Failed'],
          [
            'Crawling',
            stats.crawlStats.queued.toString(),
            stats.crawlStats.pending.toString(),
            stats.crawlStats.failed.toString(),
          ],
          [
            'Inference (Tag/Summarize)',
            stats.inferenceStats.queued.toString(),
            stats.inferenceStats.pending.toString(),
            stats.inferenceStats.failed.toString(),
          ],
          ['Search Indexing', stats.indexingStats.queued.toString(), '-', '-'],
          [
            'Embeddings',
            stats.embeddingsStats.queued.toString(),
            stats.embeddingsStats.pending.toString(),
            stats.embeddingsStats.failed.toString(),
          ],
          ['Video Processing', stats.videoStats.queued.toString(), '-', '-'],
          ['Webhooks', stats.webhookStats.queued.toString(), '-', '-'],
          ['Asset Preprocessing', stats.assetPreprocessingStats.queued.toString(), '-', '-'],
          ['Feeds', stats.feedStats.queued.toString(), '-', '-'],
          ['Admin Maintenance', stats.adminMaintenanceStats.queued.toString(), '-', '-'],
        ]

        ctx.terminal.stdout(
          table(data, {
            border: getBorderCharacters('ramac'),
            drawHorizontalLine: drawOuterAndHeaderLines,
          }),
        )
      } catch (error) {
        failWithError(ctx, 'Failed to get background job stats', error)
      }
    },
  })

  const recrawlLinksCmd = command('recrawl-links', {
    description: 'Recrawl all link bookmarks matching a crawl status',
    flags: {
      status: {
        type: Types.Enum('success', 'failure', 'pending', 'all'),
        required: true,
        description: 'Filter by crawl status (success, failure, pending, all)',
      },
      runInference: {
        type: Boolean,
        default: false,
        description: 'Also re-run inference after crawling',
      },
      modifiedWithin: {
        type: parseDuration,
        description: modifiedWithinDescription,
      },
    },
    run: async ctx =>
      runAdminAction(
        ctx,
        deps,
        async conn =>
          conn.api.POST('/admin/jobs/trigger/recrawl', {
            body: {
              crawlStatus: ctx.flags.status,
              runInference: ctx.flags.runInference,
              modifiedWithinSeconds: ctx.flags.modifiedWithin,
            },
          }),
        `Recrawl queued for links with crawl status ${ctx.flags.status}${modifiedWithinSuffix(ctx.flags.modifiedWithin)}`,
        'Failed to queue mass recrawl',
      ),
  })

  const modifiedWithinJobSpecs = [
    {
      name: 'reindex-all',
      path: '/admin/jobs/trigger/reindex' as const,
      description: 'Reindex all bookmarks for search',
      successSubject: 'Reindex queued for bookmarks',
      errorMessage: 'Failed to queue mass reindex',
    },
    {
      name: 'reprocess-assets',
      path: '/admin/jobs/trigger/reprocess-assets' as const,
      description: 'Reprocess all asset bookmarks in fix mode',
      successSubject: 'Asset reprocessing queued for assets',
      errorMessage: 'Failed to queue asset reprocessing',
    },
  ]

  const [reindexAllCmd, reprocessAssetsCmd] = modifiedWithinJobSpecs.map(spec =>
    command(spec.name, {
      description: spec.description,
      flags: {
        modifiedWithin: {
          type: parseDuration,
          description: modifiedWithinDescription,
        },
      },
      run: async ctx =>
        runAdminAction(
          ctx,
          deps,
          async conn => conn.api.POST(spec.path, { body: { modifiedWithinSeconds: ctx.flags.modifiedWithin } }),
          `${spec.successSubject}${modifiedWithinSuffix(ctx.flags.modifiedWithin)}`,
          spec.errorMessage,
        ),
    }),
  )

  const inferenceSpecs = [
    {
      name: 'retag-all',
      inferenceType: 'tag' as const,
      label: 'tagging',
      actionVerb: 'Retag',
      description: 'Re-run AI tagging on all bookmarks matching a status',
      errorMessage: 'Failed to queue mass retag',
    },
    {
      name: 'resummarize-all',
      inferenceType: 'summarize' as const,
      label: 'summarization',
      actionVerb: 'Resummarize',
      description: 'Re-run AI summarization on all bookmarks matching a status',
      errorMessage: 'Failed to queue mass resummarize',
    },
  ] as const

  const inferenceCmds = inferenceSpecs.map(spec =>
    command(spec.name, {
      description: spec.description,
      flags: {
        status: {
          type: Types.Enum('success', 'failure', 'pending', 'all'),
          required: true,
          description: `Filter by ${spec.label} status (success, failure, pending, all)`,
        },
        modifiedWithin: {
          type: parseDuration,
          description: modifiedWithinDescription,
        },
      },
      run: async ctx =>
        runAdminAction(
          ctx,
          deps,
          async conn =>
            conn.api.POST('/admin/jobs/trigger/inference', {
              body: {
                type: spec.inferenceType,
                status: ctx.flags.status,
                modifiedWithinSeconds: ctx.flags.modifiedWithin,
              },
            }),
          `${spec.actionVerb} queued for bookmarks with ${spec.label} status ${ctx.flags.status}${modifiedWithinSuffix(ctx.flags.modifiedWithin)}`,
          spec.errorMessage,
        ),
    }),
  )

  const regenerateEmbeddingsCmd = command('regenerate-embeddings', {
    description: 'Regenerate embeddings for all bookmarks matching a status',
    flags: {
      status: {
        type: Types.Enum('failure', 'pending', 'all'),
        required: true,
        description: 'Filter by embedding status (failure, pending, all)',
      },
      modifiedWithin: {
        type: parseDuration,
        description: modifiedWithinDescription,
      },
    },
    run: async ctx =>
      runAdminAction(
        ctx,
        deps,
        async conn =>
          conn.api.POST('/admin/jobs/trigger/embeddings', {
            body: {
              status: ctx.flags.status,
              modifiedWithinSeconds: ctx.flags.modifiedWithin,
            },
          }),
        `Embedding regeneration queued for bookmarks with embedding status ${ctx.flags.status}${modifiedWithinSuffix(ctx.flags.modifiedWithin)}`,
        'Failed to queue embedding regeneration',
      ),
  })

  const jobsCmd = command('jobs', {
    description: 'Background job management commands',
    commands: [
      jobsStatsCmd,
      recrawlLinksCmd,
      reindexAllCmd,
      ...inferenceCmds,
      regenerateEmbeddingsCmd,
      reprocessAssetsCmd,
    ],
  })

  return command('admin', {
    description: 'Admin commands',
    commands: [usersCmd, bookmarksCmd, jobsCmd],
  })
}
