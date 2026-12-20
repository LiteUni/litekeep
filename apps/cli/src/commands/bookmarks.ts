import type { CliConnection } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import type { CliRuntimeDeps } from './context.ts'
import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  BookmarkTypes,
  MAX_NUM_BOOKMARKS_PER_PAGE,
  MAX_READABLE_CONTENT_MAX_CHARS,
} from '@liteuni/litekeep-shared/schemas/bookmarks'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import { ensureOk, getAssetUrl, importSingleFile, paginateCursor, requireData, uploadAsset } from '../client/client.ts'
import { printErrorMessageWithReason, printObject, printStatusMessage } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'
import { attachBookmarkToList } from './lists.ts'

type ApiBookmark = LitekeepApiSchemas['Bookmark']

interface NormalizedBookmark extends Omit<ApiBookmark, 'tags'> {
  tags: string[]
}

function normalizeBookmark(bookmark: ApiBookmark): NormalizedBookmark {
  return {
    ...bookmark,
    tags: bookmark.tags.map(t => t.name),
  }
}

function getBookmarkTitle(bookmark: ApiBookmark): string {
  if (bookmark.title !== null && bookmark.title !== undefined && bookmark.title.length > 0) {
    return bookmark.title
  }
  switch (bookmark.content.type) {
    case BookmarkTypes.LINK:
      return bookmark.content.title ?? bookmark.content.url
    case BookmarkTypes.TEXT:
      return bookmark.content.text.replaceAll(/\s+/g, ' ').slice(0, 50)
    case BookmarkTypes.ASSET:
      return bookmark.content.fileName ?? 'asset'
    case BookmarkTypes.UNKNOWN:
      return ''
    default:
      return ''
  }
}

function getBookmarkUrl(bookmark: ApiBookmark, serverAddr: string): string {
  if (bookmark.content.type === BookmarkTypes.LINK) {
    return bookmark.content.url
  }
  if (bookmark.content.type === BookmarkTypes.ASSET) {
    return getAssetUrl(serverAddr, bookmark.content.assetId)
  }
  return ''
}

function pushContentDetailLines(lines: string[], content: ApiBookmark['content']): void {
  if (content.type === BookmarkTypes.LINK) {
    if (content.author !== null && content.author !== undefined) {
      lines.push(`  Author:      ${content.author}`)
    }
    if (content.publisher !== null && content.publisher !== undefined) {
      lines.push(`  Publisher:   ${content.publisher}`)
    }
    if (content.description !== null && content.description !== undefined) {
      lines.push(`  Description: ${content.description}`)
    }
    if (content.crawlStatus !== undefined) {
      lines.push(`  Crawl:       ${content.crawlStatus}`)
    }
  } else if (content.type === BookmarkTypes.TEXT) {
    lines.push('', content.text)
  } else if (content.type === BookmarkTypes.ASSET) {
    lines.push(chalk.dim(`  Asset Id:    ${content.assetId}`))
  }
}

function pushMetadataLines(lines: string[], bookmark: ApiBookmark, url: string, tags: string): void {
  const optionalPairs: Array<[string, string | null | undefined, boolean?]> = [
    ['URL:        ', url.length > 0 ? chalk.cyan(url) : undefined],
    ['Tags:       ', tags.length > 0 ? tags : undefined],
    ['Archived:   ', bookmark.archived ? 'yes' : undefined],
    ['Favourited: ', bookmark.favourited ? 'yes' : undefined],
    ['Created:    ', new Date(bookmark.createdAt).toISOString()],
    [
      'Modified:   ',
      bookmark.modifiedAt !== null && bookmark.modifiedAt !== undefined
        ? new Date(bookmark.modifiedAt).toISOString()
        : undefined,
    ],
    ['Source:     ', bookmark.source],
    [
      'Note:       ',
      bookmark.note !== null && bookmark.note !== undefined && bookmark.note.length > 0 ? bookmark.note : undefined,
    ],
    [
      'Summary:    ',
      bookmark.summary !== null && bookmark.summary !== undefined && bookmark.summary.length > 0
        ? bookmark.summary
        : undefined,
    ],
  ]

  for (const [label, value] of optionalPairs) {
    if (value !== null && value !== undefined) {
      lines.push(`  ${label} ${value}`)
    }
  }
}

function formatBookmarkDetail(bookmark: ApiBookmark, serverAddr: string): string {
  const title = getBookmarkTitle(bookmark)
  const url = getBookmarkUrl(bookmark, serverAddr)
  const tags = bookmark.tags.map(t => t.name).join(', ')
  const type =
    bookmark.content.type === BookmarkTypes.ASSET ? `asset (${bookmark.content.assetType})` : bookmark.content.type

  const lines = [chalk.bold(title), chalk.dim(`  Id:          ${bookmark.id}`), chalk.dim(`  Type:        ${type}`)]
  pushMetadataLines(lines, bookmark, url, tags)
  pushContentDetailLines(lines, bookmark.content)

  if (bookmark.assets.length > 0) {
    lines.push('  Attachments:')
    for (const asset of bookmark.assets) {
      const name = asset.fileName ?? asset.assetType
      lines.push(
        `    - ${name}`,
        chalk.dim(`      Id:  ${asset.id}`),
        `      URL: ${chalk.cyan(getAssetUrl(serverAddr, asset.id))}`,
      )
    }
  }

  lines.push('')
  return lines.join('\n')
}

function formatBookmarkCard(bookmark: ApiBookmark, serverAddr: string): string {
  const title = getBookmarkTitle(bookmark)
  const url = getBookmarkUrl(bookmark, serverAddr)
  const tags = bookmark.tags.map(t => t.name).join(', ')
  const type =
    bookmark.content.type === BookmarkTypes.ASSET ? `asset (${bookmark.content.assetType})` : bookmark.content.type

  const lines = [
    chalk.bold(title),
    chalk.dim(`  Id:   ${bookmark.id}`),
    chalk.dim(`  Type: ${type}`),
    chalk.dim(`  Created: ${new Date(bookmark.createdAt).toISOString()}`),
  ]
  if (url.length > 0) {
    lines.push(`  URL:  ${chalk.cyan(url)}`)
  }
  if (bookmark.content.type === BookmarkTypes.LINK) {
    if (bookmark.content.author !== null && bookmark.content.author !== undefined) {
      lines.push(`  Author: ${bookmark.content.author}`)
    }
    if (bookmark.content.publisher !== null && bookmark.content.publisher !== undefined) {
      lines.push(`  Publisher: ${bookmark.content.publisher}`)
    }
  }
  if (tags.length > 0) {
    lines.push(`  Tags: ${tags}`)
  }
  if (bookmark.archived) {
    lines.push('  Archived: yes')
  }
  if (bookmark.favourited) {
    lines.push('  Favourited: yes')
  }
  if (bookmark.note !== null && bookmark.note !== undefined && bookmark.note.length > 0) {
    lines.push(`  Note: ${bookmark.note}`)
  }
  lines.push('')
  return lines.join('\n')
}

async function applyTagChanges(
  conn: CliConnection,
  terminal: CliTerminal,
  bookmarkId: string,
  addTags: string[],
  removeTags: string[],
): Promise<boolean> {
  let hadFailure = false

  if (addTags.length > 0) {
    try {
      ensureOk(
        await conn.api.POST('/bookmarks/{bookmarkId}/tags', {
          params: { path: { bookmarkId } },
          body: {
            tags: addTags.map(tagName => ({ tagName })),
          },
        }),
      )
      for (const tagName of addTags) {
        printStatusMessage(terminal, true, `Added the tag ${tagName} to the bookmark with id ${bookmarkId}`)
      }
    } catch (error) {
      hadFailure = true
      printErrorMessageWithReason(terminal, `Failed to add tags to bookmark with id "${bookmarkId}"`, error)
    }
  }

  if (removeTags.length > 0) {
    try {
      ensureOk(
        await conn.api.DELETE('/bookmarks/{bookmarkId}/tags', {
          params: { path: { bookmarkId } },
          body: {
            tags: removeTags.map(tagName => ({ tagName })),
          },
        }),
      )
      for (const tagName of removeTags) {
        printStatusMessage(terminal, true, `Removed the tag ${tagName} from the bookmark with id ${bookmarkId}`)
      }
    } catch (error) {
      hadFailure = true
      printErrorMessageWithReason(terminal, `Failed to remove tags from bookmark with id "${bookmarkId}"`, error)
    }
  }

  return !hadFailure
}

export function createBookmarksCommand(deps: CliRuntimeDeps = {}) {
  const addCmd = command('add', {
    description: 'Create a new bookmark',
    flags: {
      link: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'Link URL to add (specify multiple times for multiple links)',
      },
      note: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'Note text to add (specify multiple times for multiple notes)',
      },
      asset: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'File path of an image or PDF asset to upload and bookmark',
      },
      stdin: {
        type: Boolean,
        default: false,
        description: 'Read stdin text and store it as a note bookmark',
      },
      listId: {
        type: Types.String(),
        description: 'Add created bookmark(s) to this list id',
      },
      tagName: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'Attach this tag name to created bookmark(s)',
      },
      title: {
        type: Types.String(),
        description: 'Optional title for the bookmark(s)',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const created: NormalizedBookmark[] = []
        let hadFailure = false

        const recordError = (label: string, error: unknown) => {
          hadFailure = true
          printErrorMessageWithReason(ctx.terminal, label, error)
        }

        const createTasks: Promise<void>[] = [
          ...ctx.flags.link.map(async url => {
            try {
              const bookmark = requireData(
                await conn.api.POST('/bookmarks', {
                  body: {
                    type: BookmarkTypes.LINK,
                    url,
                    title: ctx.flags.title,
                    source: 'cli',
                  },
                }),
              )
              created.push(normalizeBookmark(bookmark))
            } catch (error) {
              recordError(`Failed to add a link bookmark for url "${url}"`, error)
            }
          }),
          ...ctx.flags.note.map(async text => {
            try {
              const bookmark = requireData(
                await conn.api.POST('/bookmarks', {
                  body: {
                    type: BookmarkTypes.TEXT,
                    text,
                    title: ctx.flags.title,
                    source: 'cli',
                  },
                }),
              )
              created.push(normalizeBookmark(bookmark))
            } catch (error) {
              recordError(`Failed to add a text bookmark with text "${text.slice(0, 50)}"`, error)
            }
          }),
        ]

        if (ctx.flags.stdin) {
          const stdinText = await ctx.terminal.readStdin()
          createTasks.push(
            (async () => {
              try {
                const bookmark = requireData(
                  await conn.api.POST('/bookmarks', {
                    body: {
                      type: BookmarkTypes.TEXT,
                      text: stdinText,
                      title: ctx.flags.title,
                      source: 'cli',
                    },
                  }),
                )
                created.push(normalizeBookmark(bookmark))
              } catch (error) {
                recordError(`Failed to add a text bookmark with text "${stdinText.slice(0, 50)}"`, error)
              }
            })(),
          )
        }

        for (const filePath of ctx.flags.asset) {
          createTasks.push(
            (async () => {
              try {
                const rawBytes = await fs.readFile(filePath)
                const fileName = path.basename(filePath)
                const uploaded = await uploadAsset(conn, new Uint8Array(rawBytes), fileName)
                const assetType = uploaded.contentType === 'application/pdf' ? 'pdf' : 'image'
                const bookmark = requireData(
                  await conn.api.POST('/bookmarks', {
                    body: {
                      type: BookmarkTypes.ASSET,
                      assetType,
                      assetId: uploaded.assetId,
                      fileName,
                      title: ctx.flags.title,
                      source: 'cli',
                    },
                  }),
                )
                created.push(normalizeBookmark(bookmark))
              } catch (error) {
                recordError(`Failed to add an asset bookmark for file "${filePath}"`, error)
              }
            })(),
          )
        }

        await Promise.allSettled(createTasks)
        printObject(ctx.terminal, created, json)

        for (const item of created) {
          const tagsOk = await applyTagChanges(conn, ctx.terminal, item.id, ctx.flags.tagName, [])
          if (!tagsOk) {
            hadFailure = true
          }
          if (ctx.flags.listId !== undefined) {
            try {
              await attachBookmarkToList(conn, ctx.flags.listId, item.id)
              printStatusMessage(
                ctx.terminal,
                true,
                `Successfully added bookmark "${item.id}" to list with id "${ctx.flags.listId}"`,
              )
            } catch (error) {
              recordError(`Failed to add bookmark "${item.id}" to list with id "${ctx.flags.listId}"`, error)
            }
          }
        }

        if (hadFailure) {
          ctx.exit(1)
        }
      } catch (error) {
        failWithError(ctx, 'Failed to add bookmarks', error)
      }
    },
  })

  const importSingleFileCmd = command('import-singlefile <file>', {
    description: 'Import a SingleFile HTML archive as a link bookmark',
    flags: {
      url: {
        type: Types.String(),
        required: true,
        description: 'Original URL of the archived page',
      },
      ifExists: {
        type: Types.Enum('skip', 'overwrite', 'overwrite-recrawl', 'append', 'append-recrawl'),
        default: 'skip',
        description: 'How to handle an existing bookmark with the same URL',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const rawBytes = await fs.readFile(ctx.args.file)
        const result = await importSingleFile(conn, {
          fileBytes: new Uint8Array(rawBytes),
          fileName: path.basename(ctx.args.file),
          url: ctx.flags.url,
          ifExists: ctx.flags.ifExists,
        })
        printObject(ctx.terminal, result, json)
      } catch (error) {
        failWithError(ctx, `Failed to import SingleFile archive "${ctx.args.file}"`, error)
      }
    },
  })

  const getCmd = command('get <id>', {
    description: 'Fetch information about a bookmark',
    flags: {
      includeContent: {
        type: Boolean,
        default: false,
        description: 'Include full bookmark content in results',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const bookmark = requireData(
          await conn.api.GET('/bookmarks/{bookmarkId}', {
            params: {
              path: { bookmarkId: ctx.args.id },
              query: { includeContent: ctx.flags.includeContent },
            },
          }),
        )
        if (json) {
          printObject(ctx.terminal, normalizeBookmark(bookmark), true)
        } else {
          ctx.terminal.stdout(formatBookmarkDetail(bookmark, conn.serverAddr))
        }
      } catch (error) {
        failWithError(ctx, `Failed to get the bookmark with id "${ctx.args.id}"`, error)
      }
    },
  })

  const contentCmd = command('content <id>', {
    description: 'Fetch a bounded chunk of readable bookmark content',
    flags: {
      format: {
        type: Types.Enum('markdown', 'text'),
        description: 'Content format (markdown or text)',
      },
      maxChars: {
        type: Types.Integer({ min: 1, max: MAX_READABLE_CONTENT_MAX_CHARS }),
        description: `Maximum Unicode characters to fetch (max ${MAX_READABLE_CONTENT_MAX_CHARS})`,
      },
      cursor: {
        type: Types.String(),
        description: 'Continuation cursor from a previous response',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const result = requireData(
          await conn.api.GET('/bookmarks/{bookmarkId}/content', {
            params: {
              path: { bookmarkId: ctx.args.id },
              query: {
                format: ctx.flags.format,
                maxChars: ctx.flags.maxChars,
                cursor: ctx.flags.cursor,
              },
            },
          }),
        )
        if (json) {
          printObject(ctx.terminal, result, true)
        } else {
          if (result.content.length > 0) {
            ctx.terminal.stdout(result.content)
          }
          if (result.nextCursor !== null) {
            ctx.terminal.stderr(`Next cursor: ${result.nextCursor}`)
          }
        }
      } catch (error) {
        failWithError(ctx, `Failed to fetch readable content for bookmark "${ctx.args.id}"`, error)
      }
    },
  })

  const updateCmd = command('update <id>', {
    description: 'Update a bookmark',
    flags: {
      title: {
        type: Types.String(),
        description: 'Update bookmark title',
      },
      note: {
        type: Types.String(),
        description: 'Update bookmark note',
      },
      description: {
        type: Types.String(),
        description: 'Update bookmark description',
      },
      archive: {
        type: Boolean,
        negatable: true,
        default: () => undefined as boolean | undefined,
        description: 'Archive or unarchive (--no-archive) the bookmark',
      },
      favourite: {
        type: Boolean,
        negatable: true,
        default: () => undefined as boolean | undefined,
        description: 'Favourite or unfavourite (--no-favourite) the bookmark',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const updated = requireData(
          await conn.api.PATCH('/bookmarks/{bookmarkId}', {
            params: { path: { bookmarkId: ctx.args.id } },
            body: {
              archived: ctx.flags.archive,
              favourited: ctx.flags.favourite,
              title: ctx.flags.title,
              note: ctx.flags.note,
              description: ctx.flags.description,
            },
          }),
        )
        printObject(ctx.terminal, updated, json)
      } catch (error) {
        failWithError(ctx, `Failed to update bookmark with id "${ctx.args.id}"`, error)
      }
    },
  })

  const updateTagsCmd = command('update-tags <id>', {
    description: 'Update the tags of a bookmark',
    flags: {
      addTag: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'Tag name to add (specify multiple times for multiple tags)',
      },
      removeTag: {
        type: Types.String(),
        multiple: true,
        default: () => [] as string[],
        description: 'Tag name to remove (specify multiple times for multiple tags)',
      },
    },
    run: async ctx => {
      try {
        const { conn } = resolveRuntimeConnection(ctx, deps)
        const ok = await applyTagChanges(conn, ctx.terminal, ctx.args.id, ctx.flags.addTag, ctx.flags.removeTag)
        if (!ok) {
          ctx.exit(1)
        }
      } catch (error) {
        failWithError(ctx, `Failed to update tags for bookmark "${ctx.args.id}"`, error)
      }
    },
  })

  const listCmd = command('list', {
    description: 'List bookmarks',
    flags: {
      includeArchived: {
        type: Boolean,
        default: false,
        description: 'Include archived bookmarks',
      },
      listId: {
        type: Types.String(),
        description: 'Filter by list id',
      },
      tagId: {
        type: Types.String(),
        description: 'Filter by tag id',
      },
      feedId: {
        type: Types.String(),
        description: 'Filter by RSS feed id',
      },
      includeContent: {
        type: Boolean,
        default: false,
        description: 'Include full bookmark content in results',
      },
      limit: {
        type: Types.Integer({ min: 1, max: MAX_NUM_BOOKMARKS_PER_PAGE }),
        default: 20,
        description: `Number of bookmarks per page (max ${MAX_NUM_BOOKMARKS_PER_PAGE})`,
      },
      all: {
        type: Boolean,
        default: false,
        description: 'Fetch all bookmarks across all pages',
      },
      cursor: {
        type: Types.String(),
        description: 'Cursor from a previous request for pagination',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const archivedFilter = ctx.flags.includeArchived ? undefined : false

        const pageResult = await paginateCursor({
          initialCursor: ctx.flags.cursor,
          all: ctx.flags.all,
          fetchPage: async cursor => {
            const resp = requireData(
              await conn.api.GET('/bookmarks', {
                params: {
                  query: {
                    archived: archivedFilter,
                    listId: ctx.flags.listId,
                    tagId: ctx.flags.tagId,
                    rssFeedId: ctx.flags.feedId,
                    includeContent: ctx.flags.includeContent,
                    limit: ctx.flags.limit,
                    cursor,
                  },
                },
              }),
            )
            return { items: resp.bookmarks, nextCursor: resp.nextCursor }
          },
        })

        if (json) {
          printObject(
            ctx.terminal,
            { bookmarks: pageResult.items.map(normalizeBookmark), nextCursor: pageResult.nextCursor },
            true,
            { maxArrayLength: null },
          )
        } else {
          for (const bookmark of pageResult.items) {
            ctx.terminal.stdout(formatBookmarkCard(bookmark, conn.serverAddr))
          }
          if (pageResult.nextCursor !== undefined) {
            ctx.terminal.stdout(`Next cursor: ${chalk.dim(pageResult.nextCursor)}`)
          }
        }
      } catch (error) {
        failWithError(ctx, 'Failed to query bookmarks', error)
      }
    },
  })

  const searchCmd = command('search <query>', {
    description: 'Search bookmarks using query matchers',
    flags: {
      limit: {
        type: Types.Integer({ min: 1, max: MAX_NUM_BOOKMARKS_PER_PAGE }),
        default: 50,
        description: 'Number of results per page',
      },
      sortOrder: {
        type: Types.Enum('relevance', 'asc', 'desc'),
        default: 'relevance',
        description: 'Sort order for results',
      },
      searchMode: {
        type: Types.Enum('fts', 'semantic', 'hybrid'),
        default: 'fts',
        description: 'Search mode (fts, semantic, or hybrid)',
      },
      includeContent: {
        type: Boolean,
        default: false,
        description: 'Include full bookmark content in results',
      },
      all: {
        type: Boolean,
        default: false,
        description: 'Fetch all results across all pages',
      },
      cursor: {
        type: Types.String(),
        description: 'Cursor from a previous request for pagination',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const pageResult = await paginateCursor({
          initialCursor: ctx.flags.cursor,
          all: ctx.flags.all,
          fetchPage: async cursor => {
            const resp = requireData(
              await conn.api.GET('/bookmarks/search', {
                params: {
                  query: {
                    q: ctx.args.query,
                    limit: ctx.flags.limit,
                    sortOrder: ctx.flags.sortOrder,
                    searchMode: ctx.flags.searchMode,
                    includeContent: ctx.flags.includeContent,
                    cursor,
                  },
                },
              }),
            )
            return { items: resp.bookmarks, nextCursor: resp.nextCursor }
          },
        })

        if (json) {
          printObject(
            ctx.terminal,
            { bookmarks: pageResult.items.map(normalizeBookmark), nextCursor: pageResult.nextCursor },
            true,
            { maxArrayLength: null },
          )
        } else {
          for (const bookmark of pageResult.items) {
            ctx.terminal.stdout(formatBookmarkCard(bookmark, conn.serverAddr))
          }
          if (pageResult.nextCursor !== undefined) {
            ctx.terminal.stdout(`Next cursor: ${chalk.dim(pageResult.nextCursor)}`)
          }
        }
      } catch (error) {
        failWithError(ctx, 'Failed to search bookmarks', error)
      }
    },
  })

  const deleteCmd = command('delete <id>', {
    description: 'Delete a bookmark',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        ensureOk(
          await conn.api.DELETE('/bookmarks/{bookmarkId}', {
            params: { path: { bookmarkId: ctx.args.id } },
          }),
        )
        if (json) {
          printObject(ctx.terminal, { id: ctx.args.id, deleted: true }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Successfully deleted bookmark with id "${ctx.args.id}"`)
        }
      } catch (error) {
        failWithError(ctx, `Failed to delete bookmark with id "${ctx.args.id}"`, error)
      }
    },
  })

  return command('bookmarks', {
    description: 'Manipulating bookmarks',
    commands: [
      addCmd,
      importSingleFileCmd,
      getCmd,
      contentCmd,
      updateCmd,
      updateTagsCmd,
      listCmd,
      searchCmd,
      deleteCmd,
    ],
  })
}
