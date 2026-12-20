import type { CliConnection } from '../client/client.ts'
import type { CliRuntimeDeps } from './context.ts'
import { listNameFromPath, listsToTree } from '@liteuni/litekeep-shared/utils/list-utils'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { getBorderCharacters, table } from 'table'
import { ensureOk, requireData } from '../client/client.ts'
import { printObject, printStatusMessage } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'

export async function attachBookmarkToList(conn: CliConnection, listId: string, bookmarkId: string): Promise<void> {
  ensureOk(
    await conn.api.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
      params: { path: { listId, bookmarkId } },
    }),
  )
}

export function createListsCommand(deps: CliRuntimeDeps = {}) {
  const listCmd = command('list', {
    description: 'List all lists',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const [listsResp, statsResp] = await Promise.all([
          conn.api.GET('/lists').then(requireData),
          conn.api.GET('/lists/stats').then(requireData),
        ])

        if (json) {
          printObject(ctx.terminal, listsResp, true)
          return
        }

        const { allPaths } = listsToTree(listsResp.lists)
        const data: string[][] = [['Id', 'Name', 'Description', 'Bookmarks']]
        for (const listPath of allPaths) {
          const leaf = listPath[listPath.length - 1]
          const count = statsResp.stats[leaf.id] ?? 0
          data.push([leaf.id, listNameFromPath(listPath), leaf.description ?? '', count.toString()])
        }

        ctx.terminal.stdout(
          table(data, {
            border: getBorderCharacters('ramac'),
            singleLine: true,
          }),
        )
      } catch (error) {
        failWithError(ctx, 'Failed to list all lists', error)
      }
    },
  })

  const createCmd = command('create', {
    description: 'Create a new list',
    flags: {
      name: {
        type: Types.String(),
        required: true,
        description: 'Name of the list',
      },
      icon: {
        type: Types.String(),
        required: true,
        description: 'Icon of the list (one emoji)',
      },
      type: {
        type: Types.Enum('manual', 'smart'),
        default: 'manual',
        description: 'Type of the list (manual or smart)',
      },
      description: {
        type: Types.String(),
        description: 'Description of the list',
      },
      query: {
        type: Types.String(),
        description: 'Search query for smart lists',
      },
      parentId: {
        type: Types.String(),
        description: 'Id of the parent list',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const body =
          ctx.flags.type === 'smart'
            ? {
                name: ctx.flags.name,
                icon: ctx.flags.icon,
                type: 'smart' as const,
                description: ctx.flags.description,
                query: ctx.flags.query ?? '',
                parentId: ctx.flags.parentId ?? null,
              }
            : {
                name: ctx.flags.name,
                icon: ctx.flags.icon,
                type: 'manual' as const,
                description: ctx.flags.description,
                parentId: ctx.flags.parentId ?? null,
              }
        const created = requireData(await conn.api.POST('/lists', { body }))
        printObject(ctx.terminal, created, json)
      } catch (error) {
        failWithError(ctx, 'Failed to create list', error)
      }
    },
  })

  const deleteCmd = command('delete <id>', {
    description: 'Delete a list',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        ensureOk(
          await conn.api.DELETE('/lists/{listId}', {
            params: { path: { listId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { id: ctx.args.id, deleted: true }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Successfully deleted list with id "${ctx.args.id}"`)
        }
      } catch (error) {
        failWithError(ctx, `Failed to delete list with id "${ctx.args.id}"`, error)
      }
    },
  })

  const getCmd = command('get <id>', {
    description: 'Get a list by id',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const list = requireData(
          await conn.api.GET('/lists/{listId}', {
            params: { path: { listId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, list, true)
          return
        }

        const lines = [
          chalk.bold(`${list.icon} ${list.name}`),
          chalk.dim(`  Id:   ${list.id}`),
          chalk.dim(`  Type: ${list.type}`),
        ]
        if (list.description !== null && list.description !== undefined && list.description.length > 0) {
          lines.push(`  Description: ${list.description}`)
        }
        if (list.query !== null && list.query !== undefined && list.query.length > 0) {
          lines.push(`  Query: ${list.query}`)
        }
        if (list.parentId !== null && list.parentId !== undefined && list.parentId.length > 0) {
          lines.push(`  Parent: ${list.parentId}`)
        }
        lines.push(`  Public: ${list.public ? 'yes' : 'no'}`)
        if (list.userRole !== undefined) {
          lines.push(`  Role: ${list.userRole}`)
        }
        if (list.hasCollaborators === true) {
          lines.push('  Collaborators: yes')
        }
        lines.push('')
        ctx.terminal.stdout(lines.join('\n'))
      } catch (error) {
        failWithError(ctx, 'Failed to get the list', error)
      }
    },
  })

  const addBookmarkCmd = command('add-bookmark', {
    description: 'Add a bookmark to a list',
    flags: {
      list: {
        type: Types.String(),
        required: true,
        description: 'Id of the list',
      },
      bookmark: {
        type: Types.String(),
        required: true,
        description: 'Id of the bookmark',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        await attachBookmarkToList(conn, ctx.flags.list, ctx.flags.bookmark)
        if (json) {
          printObject(ctx.terminal, { listId: ctx.flags.list, bookmarkId: ctx.flags.bookmark, added: true }, true)
        } else {
          printStatusMessage(
            ctx.terminal,
            true,
            `Successfully added bookmark "${ctx.flags.bookmark}" to list with id "${ctx.flags.list}"`,
          )
        }
      } catch (error) {
        failWithError(ctx, `Failed to add bookmark "${ctx.flags.bookmark}" to list with id "${ctx.flags.list}"`, error)
      }
    },
  })

  const removeBookmarkCmd = command('remove-bookmark', {
    description: 'Remove a bookmark from a list',
    flags: {
      list: {
        type: Types.String(),
        required: true,
        description: 'Id of the list',
      },
      bookmark: {
        type: Types.String(),
        required: true,
        description: 'Id of the bookmark',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        ensureOk(
          await conn.api.DELETE('/lists/{listId}/bookmarks/{bookmarkId}', {
            params: { path: { listId: ctx.flags.list, bookmarkId: ctx.flags.bookmark } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { listId: ctx.flags.list, bookmarkId: ctx.flags.bookmark, removed: true }, true)
        } else {
          printStatusMessage(
            ctx.terminal,
            true,
            `Successfully removed bookmark "${ctx.flags.bookmark}" from list with id "${ctx.flags.list}"`,
          )
        }
      } catch (error) {
        failWithError(
          ctx,
          `Failed to remove bookmark "${ctx.flags.bookmark}" from list with id "${ctx.flags.list}"`,
          error,
        )
      }
    },
  })

  return command('lists', {
    description: 'Manipulating lists',
    commands: [listCmd, createCmd, deleteCmd, getCmd, addBookmarkCmd, removeBookmarkCmd],
  })
}
