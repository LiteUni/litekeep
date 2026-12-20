import type { CliConnection } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import type { CliRuntimeDeps } from './context.ts'
import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import { BookmarkTypes, MAX_NUM_BOOKMARKS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { MAX_NUM_TAGS_PER_PAGE } from '@liteuni/litekeep-shared/schemas/tags'
import chalk from 'chalk'
import { command, Types } from 'clerc'
import {
  createConnection,
  downloadAsset,
  ensureOk,
  paginateCursor,
  requireData,
  uploadAsset,
} from '../client/client.ts'
import { createProgressReporter, printErrorMessageWithReason, printStatusMessage } from '../display/output.ts'
import { confirmPrompt, failWithError, resolveRuntimeConnection } from './context.ts'

type ApiList = LitekeepApiSchemas['List']
type ApiBookmark = LitekeepApiSchemas['Bookmark']
type ApiRule = LitekeepApiSchemas['RuleEngineRule']
type ApiRuleCondition = LitekeepApiSchemas['RuleEngineCondition']

interface RuleIdMaps {
  tagIdMap: Map<string, string>
  listIdMap: Map<string, string>
  feedIdMap: Map<string, string>
}

async function migrateUserSettings(src: CliConnection, dest: CliConnection): Promise<void> {
  const settings = requireData(await src.api.GET('/users/me/settings'))
  ensureOk(await dest.api.PATCH('/users/me/settings', { body: settings }))
}

function findMatchingList(list: ApiList, parentDestId: string | undefined, destLists: ApiList[]): ApiList | undefined {
  return destLists.find(
    dl =>
      dl.name === list.name &&
      dl.icon === list.icon &&
      (dl.description ?? null) === (list.description ?? null) &&
      dl.type === list.type &&
      (dl.query ?? null) === (list.query ?? null) &&
      (dl.parentId ?? undefined) === parentDestId,
  )
}

async function syncListPublicVisibility(dest: CliConnection, listId: string, isPublic: boolean): Promise<void> {
  try {
    ensureOk(
      await dest.api.PATCH('/lists/{listId}', {
        params: { path: { listId } },
        body: { public: isPublic },
      }),
    )
  } catch {
    // Visibility alignment is best-effort
  }
}

async function createDestinationList(
  dest: CliConnection,
  list: ApiList,
  parentDestId: string | undefined,
): Promise<ApiList> {
  const body =
    list.type === 'smart'
      ? {
          name: list.name,
          description: list.description ?? undefined,
          icon: list.icon,
          type: 'smart' as const,
          query: list.query ?? '',
          parentId: parentDestId ?? null,
        }
      : {
          name: list.name,
          description: list.description ?? undefined,
          icon: list.icon,
          type: 'manual' as const,
          parentId: parentDestId ?? null,
        }

  const createdList = requireData(await dest.api.POST('/lists', { body }))
  if (list.public) {
    await syncListPublicVisibility(dest, createdList.id, true)
  }
  return createdList
}

async function reconcileDestinationList(
  dest: CliConnection,
  list: ApiList,
  parentDestId: string | undefined,
  destLists: ApiList[],
): Promise<{ destId: string; wasCreated: boolean }> {
  const match = findMatchingList(list, parentDestId, destLists)
  if (match !== undefined) {
    if (match.public !== list.public) {
      await syncListPublicVisibility(dest, match.id, list.public)
    }
    return { destId: match.id, wasCreated: false }
  }

  const createdList = await createDestinationList(dest, list, parentDestId)
  destLists.push(createdList)
  return { destId: createdList.id, wasCreated: true }
}

async function migrateLists(
  src: CliConnection,
  dest: CliConnection,
  onProgress: (created: number, alreadyExists: number, total: number) => void,
): Promise<{ lists: ApiList[]; listIdMap: Map<string, string>; createdCount: number }> {
  const { lists } = requireData(await src.api.GET('/lists'))
  const destLists = [...requireData(await dest.api.GET('/lists')).lists]
  const remaining = new Map(lists.map(l => [l.id, l]))
  const created = new Map<string, string>()
  let createdCount = 0
  let alreadyExistsCount = 0

  while (remaining.size > 0) {
    const ready = Array.from(remaining.values()).filter(
      list => list.parentId === null || list.parentId === undefined || created.has(list.parentId),
    )
    if (ready.length === 0) {
      throw new Error('Could not resolve list hierarchy due to missing parents')
    }

    for (const list of ready) {
      const parentDestId =
        list.parentId !== null && list.parentId !== undefined ? created.get(list.parentId) : undefined
      const { destId, wasCreated } = await reconcileDestinationList(dest, list, parentDestId, destLists)
      created.set(list.id, destId)
      createdCount += wasCreated ? 1 : 0
      alreadyExistsCount += wasCreated ? 0 : 1
      remaining.delete(list.id)
      onProgress(createdCount, alreadyExistsCount, lists.length)
    }
  }

  return { lists, listIdMap: created, createdCount }
}

async function migrateFeeds(
  src: CliConnection,
  dest: CliConnection,
  onProgress: (created: number, total: number) => void,
): Promise<{ idMap: Map<string, string>; count: number }> {
  const { feeds } = requireData(await src.api.GET('/feeds'))
  const idMap = new Map<string, string>()
  let created = 0

  for (const feed of feeds) {
    const createdFeed = requireData(
      await dest.api.POST('/feeds', {
        body: { name: feed.name, url: feed.url, enabled: feed.enabled },
      }),
    )
    idMap.set(feed.id, createdFeed.id)
    created += 1
    onProgress(created, feeds.length)
  }

  return { idMap, count: feeds.length }
}

async function migratePrompts(
  src: CliConnection,
  dest: CliConnection,
  onProgress: (created: number, total: number) => void,
): Promise<number> {
  const { prompts } = requireData(await src.api.GET('/prompts'))
  let created = 0

  for (const prompt of prompts) {
    const createdPrompt = requireData(
      await dest.api.POST('/prompts', {
        body: { text: prompt.text, appliesTo: prompt.appliesTo },
      }),
    )
    if (prompt.enabled !== createdPrompt.enabled) {
      requireData(
        await dest.api.PATCH('/prompts/{promptId}', {
          params: { path: { promptId: createdPrompt.id } },
          body: { enabled: prompt.enabled },
        }),
      )
    }
    created += 1
    onProgress(created, prompts.length)
  }

  return created
}

async function migrateWebhooks(
  src: CliConnection,
  dest: CliConnection,
  onProgress: (created: number, total: number) => void,
): Promise<number> {
  const { webhooks } = requireData(await src.api.GET('/webhooks'))
  onProgress(0, webhooks.length)
  let created = 0

  for (const webhook of webhooks) {
    requireData(
      await dest.api.POST('/webhooks', {
        body: { url: webhook.url, events: webhook.events },
      }),
    )
    created += 1
    onProgress(created, webhooks.length)
  }

  return created
}

async function fetchAllTags(conn: CliConnection) {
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
  return items
}

async function migrateTags(
  src: CliConnection,
  dest: CliConnection,
  onProgress: (ensured: number, total: number) => void,
): Promise<{ idMap: Map<string, string>; count: number }> {
  const srcTags = await fetchAllTags(src)
  let ensured = 0

  for (const tag of srcTags) {
    try {
      await dest.api.POST('/tags', { body: { name: tag.name } })
    } catch {
      // Existing tag names are mapped via destination lookup below
    }
    ensured += 1
    onProgress(ensured, srcTags.length)
  }

  const destTags = await fetchAllTags(dest)
  const nameToDestId = new Map(destTags.map(t => [t.name, t.id]))
  const idMap = new Map<string, string>()

  for (const tag of srcTags) {
    const destId = nameToDestId.get(tag.name)
    if (destId !== undefined) {
      idMap.set(tag.id, destId)
    }
  }

  return { idMap, count: srcTags.length }
}

function remapCondition(condition: ApiRuleCondition, maps: RuleIdMaps): ApiRuleCondition {
  if (condition.type === 'hasTag') {
    return { ...condition, tagId: maps.tagIdMap.get(condition.tagId) ?? condition.tagId }
  }
  if (condition.type === 'importedFromFeed') {
    return { ...condition, feedId: maps.feedIdMap.get(condition.feedId) ?? condition.feedId }
  }
  if (condition.type === 'and' || condition.type === 'or') {
    return { ...condition, conditions: condition.conditions.map(nested => remapCondition(nested, maps)) }
  }
  return condition
}

function remapEvent(event: ApiRule['event'], maps: RuleIdMaps): ApiRule['event'] {
  if (event.type === 'tagAdded' || event.type === 'tagRemoved') {
    return { ...event, tagId: maps.tagIdMap.get(event.tagId) ?? event.tagId }
  }
  if (event.type === 'addedToList' || event.type === 'removedFromList') {
    return { ...event, listIds: event.listIds.map(id => maps.listIdMap.get(id) ?? id) }
  }
  return event
}

function remapAction(action: ApiRule['actions'][number], maps: RuleIdMaps): ApiRule['actions'][number] {
  if (action.type === 'addTag' || action.type === 'removeTag') {
    return { ...action, tagId: maps.tagIdMap.get(action.tagId) ?? action.tagId }
  }
  if (action.type === 'addToList' || action.type === 'removeFromList') {
    return { ...action, listId: maps.listIdMap.get(action.listId) ?? action.listId }
  }
  return action
}

function remapRuleIds(rule: ApiRule, maps: RuleIdMaps): Omit<ApiRule, 'id'> {
  return {
    name: rule.name,
    description: rule.description,
    enabled: rule.enabled,
    event: remapEvent(rule.event, maps),
    condition: remapCondition(rule.condition, maps),
    actions: rule.actions.map(action => remapAction(action, maps)),
  }
}

async function migrateRules(
  src: CliConnection,
  dest: CliConnection,
  terminal: CliTerminal,
  maps: RuleIdMaps,
  onProgress: (created: number, total: number) => void,
): Promise<number> {
  const { rules } = requireData(await src.api.GET('/rules'))
  let migrated = 0

  for (const rule of rules) {
    try {
      requireData(await dest.api.POST('/rules', { body: remapRuleIds(rule, maps) }))
      migrated += 1
      onProgress(migrated, rules.length)
    } catch (error) {
      printErrorMessageWithReason(terminal, `Failed migrating rule "${rule.id}"`, error)
    }
  }

  return migrated
}

async function buildBookmarkListMembership(
  src: CliConnection,
  srcLists: ApiList[],
  onProgress: (processedLists: number, totalLists: number) => void,
): Promise<{ bookmarkListsMap: Map<string, string[]>; scannedLists: number }> {
  const bookmarkToLists = new Map<string, string[]>()
  let processed = 0

  for (const list of srcLists) {
    if (list.type !== 'manual') {
      processed += 1
      onProgress(processed, srcLists.length)
      continue
    }

    const { items: bookmarkIds } = await paginateCursor({
      all: true,
      fetchPage: async cursor => {
        const resp = requireData(
          await src.api.GET('/bookmarks', {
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

    for (const bookmarkId of bookmarkIds) {
      const existing = bookmarkToLists.get(bookmarkId) ?? []
      existing.push(list.id)
      bookmarkToLists.set(bookmarkId, existing)
    }

    processed += 1
    onProgress(processed, srcLists.length)
  }

  return { bookmarkListsMap: bookmarkToLists, scannedLists: processed }
}

async function createBookmarkOnDestination(
  src: CliConnection,
  dest: CliConnection,
  bookmark: ApiBookmark,
  excludeAssets: boolean,
): Promise<{ createdId?: string; skippedAsset?: boolean }> {
  const common = {
    title: bookmark.title ?? undefined,
    archived: bookmark.archived,
    favourited: bookmark.favourited,
    note: bookmark.note ?? undefined,
    summary: bookmark.summary ?? undefined,
    createdAt: bookmark.createdAt,
    crawlPriority: 'low' as const,
    source: bookmark.source ?? undefined,
  }

  switch (bookmark.content.type) {
    case BookmarkTypes.LINK: {
      const nb = requireData(
        await dest.api.POST('/bookmarks', {
          body: { ...common, type: BookmarkTypes.LINK, url: bookmark.content.url },
        }),
      )
      return { createdId: nb.id }
    }
    case BookmarkTypes.TEXT: {
      const nb = requireData(
        await dest.api.POST('/bookmarks', {
          body: {
            ...common,
            type: BookmarkTypes.TEXT,
            text: bookmark.content.text,
            sourceUrl: bookmark.content.sourceUrl ?? undefined,
          },
        }),
      )
      return { createdId: nb.id }
    }
    case BookmarkTypes.ASSET: {
      if (excludeAssets) {
        return { skippedAsset: true }
      }
      try {
        const downloadResp = await downloadAsset(src, bookmark.content.assetId)
        const contentType = downloadResp.headers.get('content-type') ?? 'application/octet-stream'
        const bytes = new Uint8Array(await downloadResp.arrayBuffer())
        const fileName = bookmark.content.fileName ?? `asset-${bookmark.id}`
        const uploaded = await uploadAsset(dest, bytes, fileName, contentType)

        const nb = requireData(
          await dest.api.POST('/bookmarks', {
            body: {
              ...common,
              type: BookmarkTypes.ASSET,
              assetType: bookmark.content.assetType,
              assetId: uploaded.assetId,
              fileName: uploaded.fileName ?? fileName,
              sourceUrl: bookmark.content.sourceUrl ?? undefined,
            },
          }),
        )
        return { createdId: nb.id }
      } catch {
        return { skippedAsset: true }
      }
    }
    case BookmarkTypes.UNKNOWN:
    default:
      return {}
  }
}

async function attachBookmarkRelations(
  dest: CliConnection,
  srcBookmark: ApiBookmark,
  createdId: string,
  excludeLists: boolean,
  bookmarkListsMap: Map<string, string[]>,
  listIdMap: Map<string, string>,
): Promise<void> {
  if (srcBookmark.tags.length > 0) {
    ensureOk(
      await dest.api.POST('/bookmarks/{bookmarkId}/tags', {
        params: { path: { bookmarkId: createdId } },
        body: {
          tags: srcBookmark.tags.map(t => ({ tagName: t.name, attachedBy: t.attachedBy })),
        },
      }),
    )
  }

  if (!excludeLists) {
    const srcListIds = bookmarkListsMap.get(srcBookmark.id) ?? []
    for (const srcListId of srcListIds) {
      const destListId = listIdMap.get(srcListId)
      if (destListId !== undefined) {
        ensureOk(
          await dest.api.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
            params: { path: { listId: destListId, bookmarkId: createdId } },
          }),
        )
      }
    }
  }
}

async function migrateBookmarks(
  src: CliConnection,
  dest: CliConnection,
  terminal: CliTerminal,
  opts: {
    pageSize: number
    listIdMap: Map<string, string>
    bookmarkListsMap: Map<string, string[]>
    total?: number
    excludeAssets: boolean
    excludeLists: boolean
    onProgress: (migrated: number, skippedAssets: number, total?: number) => void
  },
): Promise<{ migrated: number; skippedAssets: number }> {
  let cursor: string | undefined
  let migrated = 0
  let skippedAssets = 0

  while (true) {
    const resp = requireData(
      await src.api.GET('/bookmarks', {
        params: { query: { limit: opts.pageSize, cursor, includeContent: false } },
      }),
    )

    for (const bookmark of resp.bookmarks) {
      try {
        const result = await createBookmarkOnDestination(src, dest, bookmark, opts.excludeAssets)
        if (result.skippedAsset === true) {
          skippedAssets += 1
          continue
        }
        if (result.createdId === undefined) {
          continue
        }
        await attachBookmarkRelations(
          dest,
          bookmark,
          result.createdId,
          opts.excludeLists,
          opts.bookmarkListsMap,
          opts.listIdMap,
        )
        migrated += 1
        opts.onProgress(migrated, skippedAssets, opts.total)
      } catch (error) {
        printErrorMessageWithReason(terminal, `Failed migrating bookmark "${bookmark.id}"`, error)
      }
    }

    if (resp.nextCursor === null) {
      break
    }
    cursor = resp.nextCursor
    opts.onProgress(migrated, skippedAssets, opts.total)
  }

  return { migrated, skippedAssets }
}

async function runMigrationPipeline(
  src: CliConnection,
  dest: CliConnection,
  terminal: CliTerminal,
  flags: {
    excludeUserSettings: boolean
    excludeLists: boolean
    excludeFeeds: boolean
    excludeAiPrompts: boolean
    excludeWebhooks: boolean
    excludeTags: boolean
    excludeRules: boolean
    excludeBookmarks: boolean
    excludeAssets: boolean
    batchSize: number
  },
  progress: ReturnType<typeof createProgressReporter>,
): Promise<void> {
  let totalBookmarks: number | undefined
  try {
    totalBookmarks = requireData(await src.api.GET('/users/me/stats')).numBookmarks
  } catch {
    // Proceed without total count if stats cannot be fetched
  }

  if (!flags.excludeUserSettings) {
    progress.start('Migrating user settings')
    await migrateUserSettings(src, dest)
    progress.endSuccess()
  }

  let lists: ApiList[] = []
  let listIdMap = new Map<string, string>()
  if (!flags.excludeLists) {
    progress.start('Migrating lists')
    const startedAt = Date.now()
    const listsRes = await migrateLists(src, dest, (createdCount, existingCount, total) => {
      progress.update('Lists (created)', createdCount + existingCount, total)
    })
    lists = listsRes.lists
    listIdMap = listsRes.listIdMap
    progress.done()
    progress.endSuccess(`${listsRes.createdCount} created in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  let feedIdMap = new Map<string, string>()
  if (!flags.excludeFeeds) {
    progress.start('Migrating feeds')
    const startedAt = Date.now()
    const res = await migrateFeeds(src, dest, (c, t) => progress.update('Feeds', c, t))
    feedIdMap = res.idMap
    progress.done()
    progress.endSuccess(`${res.count} migrated in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  if (!flags.excludeAiPrompts) {
    progress.start('Migrating AI prompts')
    const startedAt = Date.now()
    const count = await migratePrompts(src, dest, (c, t) => progress.update('Prompts', c, t))
    progress.done()
    progress.endSuccess(`${count} migrated in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  if (!flags.excludeWebhooks) {
    progress.start('Migrating webhooks')
    const startedAt = Date.now()
    const count = await migrateWebhooks(src, dest, (c, t) => progress.update('Webhooks', c, t))
    progress.done()
    progress.endSuccess(`${count} migrated in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  let tagIdMap = new Map<string, string>()
  if (!flags.excludeTags) {
    progress.start('Ensuring tags on destination')
    const startedAt = Date.now()
    const res = await migrateTags(src, dest, (e, t) => progress.update('Tags', e, t))
    tagIdMap = res.idMap
    progress.done()
    progress.endSuccess(`${res.count} ensured in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  if (!flags.excludeRules && !flags.excludeLists && !flags.excludeFeeds && !flags.excludeTags) {
    progress.start('Migrating rule engine rules')
    const startedAt = Date.now()
    const count = await migrateRules(src, dest, terminal, { tagIdMap, listIdMap, feedIdMap }, (c, t) => {
      progress.update('Rules', c, t)
    })
    progress.done()
    progress.endSuccess(`${count} migrated in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  let bookmarkListsMap = new Map<string, string[]>()
  if (!flags.excludeLists && !flags.excludeBookmarks) {
    progress.start('Building list membership for bookmarks')
    const startedAt = Date.now()
    const res = await buildBookmarkListMembership(src, lists, (p, t) => progress.update('Scanning lists', p, t))
    bookmarkListsMap = res.bookmarkListsMap
    progress.done()
    progress.endSuccess(`${res.scannedLists} lists scanned in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }

  if (!flags.excludeBookmarks) {
    progress.start('Migrating bookmarks')
    const startedAt = Date.now()
    const res = await migrateBookmarks(src, dest, terminal, {
      pageSize: flags.batchSize,
      listIdMap,
      bookmarkListsMap,
      total: totalBookmarks,
      excludeAssets: flags.excludeAssets,
      excludeLists: flags.excludeLists,
      onProgress: (m, s, t) => progress.update('Bookmarks', m, t, s > 0 ? `(skipped ${s} assets)` : undefined),
    })
    progress.done()
    const skippedPart = res.skippedAssets > 0 ? `, ${res.skippedAssets} skipped` : ''
    progress.endSuccess(`${res.migrated} migrated${skippedPart} in ${Math.round((Date.now() - startedAt) / 1000)}s`)
  }
}

export function createMigrateCommand(deps: CliRuntimeDeps = {}) {
  return command('migrate', {
    description: 'Migrate data from a source server to a destination server',
    flags: {
      destServer: {
        type: Types.String(),
        required: true,
        description: 'Destination server base URL (e.g. https://dest.example.com)',
      },
      destApiKey: {
        type: Types.String(),
        required: true,
        description: 'API key for the destination server',
      },
      yes: {
        short: 'y',
        type: Boolean,
        default: false,
        description: 'Skip confirmation prompt',
      },
      excludeAssets: {
        type: Boolean,
        default: false,
        description: 'Exclude assets (skip asset bookmarks)',
      },
      excludeLists: {
        type: Boolean,
        default: false,
        description: 'Exclude lists and list membership',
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
      excludeBookmarks: {
        type: Boolean,
        default: false,
        description: 'Exclude bookmarks migration',
      },
      excludeTags: {
        type: Boolean,
        default: false,
        description: 'Exclude tags migration',
      },
      excludeUserSettings: {
        type: Boolean,
        default: false,
        description: 'Exclude user settings migration',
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
        const { conn: src } = resolveRuntimeConnection(ctx, deps)
        const connect = deps.createConnection ?? createConnection
        const dest = connect({
          serverAddr: ctx.flags.destServer,
          apiKey: ctx.flags.destApiKey,
          fetch: deps.fetch,
        })

        if (!ctx.flags.yes) {
          const accepted = await confirmPrompt(
            `About to migrate data from "${src.serverAddr}" to "${dest.serverAddr}". Proceed? (yes/no): `,
            ctx.terminal,
            deps,
            'Migration aborted by user',
          )
          if (!accepted) {
            return
          }
        }

        ctx.terminal.stdout('')
        ctx.terminal.stdout(chalk.bold('LiteKeep Migration'))
        ctx.terminal.stdout(`${chalk.gray('From:')} ${src.serverAddr}`)
        ctx.terminal.stdout(`${chalk.gray('To:  ')} ${dest.serverAddr}`)
        ctx.terminal.stdout('')

        await runMigrationPipeline(src, dest, ctx.terminal, ctx.flags, progress)
        printStatusMessage(ctx.terminal, true, 'Migration completed successfully')
      } catch (error) {
        progress.endFail()
        failWithError(ctx, 'Migration failed', error)
      }
    },
  })
}
