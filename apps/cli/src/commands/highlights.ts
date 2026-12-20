import type { CliRuntimeDeps } from './context.ts'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { ensureOk, paginateCursor, requireData } from '../client/client.ts'
import { printObject, printStatusMessage } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'

interface HighlightCard {
  id: string
  bookmarkId: string
  text: string | null
  note: string | null
  color: string
  createdAt: string
}

function formatHighlightCard(highlight: HighlightCard): string {
  const lines = [
    chalk.bold(highlight.text ?? '(no text)'),
    chalk.dim(`  Id:       ${highlight.id}`),
    chalk.dim(`  Bookmark: ${highlight.bookmarkId}`),
    chalk.dim(`  Color:    ${highlight.color}`),
    chalk.dim(`  Created:  ${new Date(highlight.createdAt).toISOString()}`),
  ]
  if (highlight.note !== null && highlight.note.length > 0) {
    lines.push(`  Note:     ${highlight.note}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function createHighlightsCommand(deps: CliRuntimeDeps = {}) {
  const listCmd = command('list', {
    description: 'List all highlights',
    flags: {
      bookmark: {
        type: Types.String(),
        description: 'List highlights for a specific bookmark',
      },
      limit: {
        type: Types.Integer({ min: 1 }),
        default: 20,
        description: 'Number of highlights per page',
      },
      all: {
        type: Boolean,
        default: false,
        description: 'Fetch all highlights across all pages',
      },
      cursor: {
        type: Types.String(),
        description: 'Cursor from a previous request for pagination',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)

        if (ctx.flags.bookmark !== undefined) {
          const resp = requireData(
            await conn.api.GET('/bookmarks/{bookmarkId}/highlights', {
              params: { path: { bookmarkId: ctx.flags.bookmark } },
            }),
          )
          if (json) {
            printObject(ctx.terminal, resp.highlights, true)
          } else {
            for (const highlight of resp.highlights) {
              ctx.terminal.stdout(formatHighlightCard(highlight))
            }
          }
          return
        }

        const pageResult = await paginateCursor({
          initialCursor: ctx.flags.cursor,
          all: ctx.flags.all,
          fetchPage: async cursor => {
            const resp = requireData(
              await conn.api.GET('/highlights', {
                params: {
                  query: {
                    limit: ctx.flags.limit,
                    cursor,
                  },
                },
              }),
            )
            return { items: resp.highlights, nextCursor: resp.nextCursor }
          },
        })

        if (json) {
          printObject(ctx.terminal, { highlights: pageResult.items, nextCursor: pageResult.nextCursor }, true, {
            maxArrayLength: null,
          })
        } else {
          for (const highlight of pageResult.items) {
            ctx.terminal.stdout(formatHighlightCard(highlight))
          }
          if (pageResult.nextCursor !== undefined) {
            ctx.terminal.stdout(`Next cursor: ${chalk.dim(pageResult.nextCursor)}`)
          }
        }
      } catch (error) {
        failWithError(ctx, 'Failed to list highlights', error)
      }
    },
  })

  const getCmd = command('get <id>', {
    description: 'Get a highlight by id',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const highlight = requireData(
          await conn.api.GET('/highlights/{highlightId}', {
            params: { path: { highlightId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, highlight, true)
        } else {
          ctx.terminal.stdout(formatHighlightCard(highlight))
        }
      } catch (error) {
        failWithError(ctx, `Failed to get highlight with id "${ctx.args.id}"`, error)
      }
    },
  })

  const deleteCmd = command('delete <id>', {
    description: 'Delete a highlight',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        ensureOk(
          await conn.api.DELETE('/highlights/{highlightId}', {
            params: { path: { highlightId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { id: ctx.args.id, deleted: true }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Successfully deleted highlight "${ctx.args.id}"`)
        }
      } catch (error) {
        failWithError(ctx, `Failed to delete highlight with id "${ctx.args.id}"`, error)
      }
    },
  })

  return command('highlights', {
    description: 'Manipulating highlights',
    commands: [listCmd, getCmd, deleteCmd],
  })
}
