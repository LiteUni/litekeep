import type { CliConnection } from '../client/client.ts'
import type { CliRuntimeDeps } from './context.ts'
import { MAX_NUM_TAGS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/tags'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { getBorderCharacters, table } from 'table'
import { ensureOk, paginateCursor, requireData } from '../client/client.ts'
import { printObject, printStatusMessage } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'

async function resolveTagId(conn: CliConnection, idArg?: string, nameFlag?: string): Promise<string> {
  if (idArg !== undefined) {
    return idArg
  }
  const tagsResp = requireData(
    await conn.api.GET('/tags', {
      params: { query: { nameContains: nameFlag } },
    }),
  )
  const exactMatch = tagsResp.tags.find(t => t.name === nameFlag)
  if (exactMatch === undefined) {
    throw new Error(`No tag found with the name "${nameFlag}"`)
  }
  return exactMatch.id
}

function formatTagDetail(tag: {
  id: string
  name: string
  numBookmarks: number
  numBookmarksByAttachedType: Record<string, number>
}): string {
  const lines = [chalk.bold(tag.name), chalk.dim(`  Id:        ${tag.id}`), `  Bookmarks: ${tag.numBookmarks}`]
  const humanCount = tag.numBookmarksByAttachedType.human ?? 0
  const aiCount = tag.numBookmarksByAttachedType.ai ?? 0
  if (humanCount > 0 || aiCount > 0) {
    const parts: string[] = []
    if (humanCount > 0) {
      parts.push(`${humanCount} by human`)
    }
    if (aiCount > 0) {
      parts.push(`${aiCount} by AI`)
    }
    lines.push(`  Breakdown: ${parts.join(', ')}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function createTagsCommand(deps: CliRuntimeDeps = {}) {
  const listCmd = command('list', {
    description: 'List all tags',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const { items } = await paginateCursor({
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
        const tags = items.toSorted((a, b) => b.numBookmarks - a.numBookmarks)

        if (json) {
          printObject(ctx.terminal, tags, true)
        } else {
          const data: string[][] = [['Id', 'Name', 'Num bookmarks']]
          for (const tag of tags) {
            data.push([tag.id, tag.name, tag.numBookmarks.toString()])
          }
          ctx.terminal.stdout(
            table(data, {
              border: getBorderCharacters('ramac'),
              singleLine: true,
            }),
          )
        }
      } catch (error) {
        failWithError(ctx, 'Failed to list all tags', error)
      }
    },
  })

  const getCmd = command('get [id]', {
    description: 'Get a tag by id or name',
    flags: {
      name: {
        type: Types.String(),
        description: 'Name of the tag to look up',
      },
    },
    run: async ctx => {
      if (ctx.args.id === undefined && ctx.flags.name === undefined) {
        ctx.terminal.stderr('Error: either <id> or --name must be provided')
        ctx.exit(1)
      }

      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const tagId = await resolveTagId(conn, ctx.args.id, ctx.flags.name)
        const tag = requireData(
          await conn.api.GET('/tags/{tagId}', {
            params: { path: { tagId } },
          }),
        )

        if (json) {
          printObject(ctx.terminal, tag, true)
        } else {
          ctx.terminal.stdout(formatTagDetail(tag))
        }
      } catch (error) {
        failWithError(ctx, 'Failed to get the tag', error)
      }
    },
  })

  const mergeCmd = command('merge', {
    description: 'Merge tags into a target tag',
    flags: {
      into: {
        type: Types.String(),
        required: true,
        description: 'Id of the tag to merge into',
      },
      from: {
        type: Types.String(),
        multiple: true,
        required: true,
        description: 'Ids of the tags to merge from (specify multiple times or comma-separated)',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const result = requireData(
          await conn.api.POST('/tags/merge', {
            body: {
              intoTagId: ctx.flags.into,
              fromTagIds: ctx.flags.from,
            },
          }),
        )
        printObject(ctx.terminal, result, json)
      } catch (error) {
        failWithError(ctx, 'Failed to merge tags', error)
      }
    },
  })

  const deleteCmd = command('delete <id>', {
    description: 'Delete a tag',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        ensureOk(
          await conn.api.DELETE('/tags/{tagId}', {
            params: { path: { tagId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { id: ctx.args.id, deleted: true }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Successfully deleted the tag with the id "${ctx.args.id}"`)
        }
      } catch (error) {
        failWithError(ctx, `Failed to delete the tag with the id "${ctx.args.id}"`, error)
      }
    },
  })

  return command('tags', {
    description: 'Manipulating tags',
    commands: [listCmd, getCmd, mergeCmd, deleteCmd],
  })
}
