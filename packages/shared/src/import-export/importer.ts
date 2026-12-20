import type { ImportSource, ParsedImportFile } from './parsers'
import { MAX_BOOKMARK_NOTE_LENGTH, MAX_BOOKMARK_TEXT_LENGTH, MAX_LIST_NAME_LENGTH } from '../constants'
import { parseImportFile } from './parsers'

export interface ImportCounts {
  successes: number
  failures: number
  alreadyExisted: number
  total: number
}

export interface StagedBookmark {
  type: 'link' | 'text' | 'asset'
  url?: string
  title?: string
  content?: string
  note?: string
  tags: string[]
  listIds: string[]
  sourceAddedAt?: Date
  archived?: boolean
}

export interface ImportDeps {
  createList: (input: {
    name: string
    icon: string
    description?: string
    parentId?: string
    type?: 'manual' | 'smart'
    query?: string
  }) => Promise<{ id: string }>
  stageImportedBookmarks: (input: { importSessionId: string; bookmarks: StagedBookmark[] }) => Promise<void>
  createImportSession: (input: { name: string; rootListId: string }) => Promise<{ id: string }>
  finalizeImportStaging: (sessionId: string) => Promise<void>
}

export interface ImportOptions {
  concurrencyLimit?: number
  parsers?: Partial<Record<ImportSource, (textContent: string) => ParsedImportFile>>
}

export interface ImportResult {
  counts: ImportCounts
  rootListId: string | null
  importSessionId: string | null
}

const PATH_DELIMITER = '$$__$$'

async function createSingleImportedList(
  list: ParsedImportFile['lists'][number],
  parentId: string,
  createList: ImportDeps['createList'],
) {
  return createList({
    name: list.name.substring(0, MAX_LIST_NAME_LENGTH),
    parentId,
    icon: list.icon ?? '📁',
    description: list.description,
    ...(list.type === 'smart' && list.query !== undefined && list.query !== ''
      ? { type: 'smart', query: list.query }
      : {}),
  })
}

async function resolveReadyListsPass(
  unresolved: Map<string, ParsedImportFile['lists'][number]>,
  externalToCreatedId: Record<string, string>,
  rootListId: string,
  createList: ImportDeps['createList'],
): Promise<boolean> {
  let createdAny = false
  for (const [externalId, list] of unresolved) {
    const parentExtId = list.parentExternalId
    const hasParent = parentExtId !== undefined && parentExtId !== null && parentExtId !== ''
    if (hasParent && externalToCreatedId[parentExtId] === undefined) {
      continue
    }
    const parentId = hasParent ? externalToCreatedId[parentExtId] : rootListId
    const created = await createSingleImportedList(list, parentId, createList)
    externalToCreatedId[externalId] = created.id
    unresolved.delete(externalId)
    createdAny = true
  }
  return createdAny
}

async function createImportedLists(
  parsedLists: ParsedImportFile['lists'],
  rootListId: string,
  createList: ImportDeps['createList'],
): Promise<Record<string, string>> {
  const externalToCreatedId: Record<string, string> = {}
  if (parsedLists.length === 0) {
    return externalToCreatedId
  }

  const unresolved = new Map(parsedLists.map(list => [list.externalId, list]))

  while (unresolved.size > 0) {
    const createdAny = await resolveReadyListsPass(unresolved, externalToCreatedId, rootListId, createList)
    // Break cycles or unresolved parent references by attaching remaining lists to root
    if (!createdAny) {
      for (const [externalId, list] of unresolved) {
        const created = await createSingleImportedList(list, rootListId, createList)
        externalToCreatedId[externalId] = created.id
      }
      break
    }
  }
  return externalToCreatedId
}

function collectRequiredPaths(parsedBookmarks: ParsedImportFile['bookmarks']): [string, string][] {
  const allRequiredPaths = new Map<string, string>()
  for (const bookmark of parsedBookmarks) {
    if (bookmark.listExternalIds && bookmark.listExternalIds.length > 0) {
      continue
    }
    for (const path of bookmark.paths) {
      for (let i = 1; i <= path.length; i++) {
        const subPath = path.slice(0, i)
        const pathKey = subPath.join(PATH_DELIMITER)
        if (!allRequiredPaths.has(pathKey)) {
          allRequiredPaths.set(pathKey, subPath[subPath.length - 1])
        }
      }
    }
  }
  return Array.from(allRequiredPaths.entries()).sort(
    ([a], [b]) => a.split(PATH_DELIMITER).length - b.split(PATH_DELIMITER).length,
  )
}

async function createFolderPathMap(
  parsedBookmarks: ParsedImportFile['bookmarks'],
  rootListId: string,
  createList: ImportDeps['createList'],
): Promise<Record<string, string>> {
  const pathMap: Record<string, string> = { '': rootListId }
  for (const [pathKey, folderName] of collectRequiredPaths(parsedBookmarks)) {
    const parentKey = pathKey.split(PATH_DELIMITER).slice(0, -1).join(PATH_DELIMITER)
    const parentId = pathMap[parentKey] || rootListId
    const folderList = await createList({
      name: folderName.substring(0, MAX_LIST_NAME_LENGTH),
      parentId,
      icon: '📁',
    })
    pathMap[pathKey] = folderList.id
  }
  return pathMap
}

function toStagedBookmark(
  bookmark: ParsedImportFile['bookmarks'][number],
  rootListId: string,
  externalToCreatedId: Record<string, string>,
  pathMap: Record<string, string>,
): StagedBookmark {
  const listIdsFromPaths =
    bookmark.paths.length === 0
      ? [rootListId]
      : [
          ...new Set(
            bookmark.paths.map(path =>
              path.length === 0 ? rootListId : pathMap[path.join(PATH_DELIMITER)] || rootListId,
            ),
          ),
        ]

  const externalListIds = bookmark.listExternalIds ?? []
  const listIdsFromExternal =
    externalListIds.length > 0
      ? [...new Set(externalListIds.map(id => externalToCreatedId[id]))].filter((id): id is string => Boolean(id))
      : []

  let type: 'link' | 'text' | 'asset' = 'link'
  let url: string | undefined
  let textContent: string | undefined

  if (bookmark.content?.type === 'link') {
    type = 'link'
    url = bookmark.content.url
  } else if (bookmark.content?.type === 'text') {
    type = 'text'
    textContent = bookmark.content.text
  }

  return {
    type,
    url,
    title: bookmark.title,
    content: textContent?.substring(0, MAX_BOOKMARK_TEXT_LENGTH),
    note: bookmark.notes?.substring(0, MAX_BOOKMARK_NOTE_LENGTH),
    tags: bookmark.tags ?? [],
    listIds: listIdsFromExternal.length > 0 ? listIdsFromExternal : listIdsFromPaths,
    sourceAddedAt: bookmark.addDate !== undefined ? new Date(bookmark.addDate * 1000) : undefined,
    archived: bookmark.archived,
  }
}

export async function importBookmarksFromFile(
  {
    file,
    source,
    rootListName,
    deps,
    onProgress,
  }: {
    file: { text: () => Promise<string> }
    source: ImportSource
    rootListName: string
    deps: ImportDeps
    onProgress?: (id: string, done: number, total: number) => void
  },
  options: ImportOptions = {},
): Promise<ImportResult> {
  const { parsers } = options

  const textContent = await file.text()
  const parsedImport = parsers?.[source] ? parsers[source](textContent) : parseImportFile(source, textContent)
  const parsedBookmarks = parsedImport.bookmarks
  const parsedLists = parsedImport.lists
  if (parsedBookmarks.length === 0) {
    return {
      counts: { successes: 0, failures: 0, alreadyExisted: 0, total: 0 },
      rootListId: null,
      importSessionId: null,
    }
  }

  const rootList = await deps.createList({ name: rootListName, icon: '⬆️' })
  const session = await deps.createImportSession({
    name: `${source.charAt(0).toUpperCase() + source.slice(1)} Import - ${new Date().toLocaleDateString()}`,
    rootListId: rootList.id,
  })

  onProgress?.(session.id, 0, parsedBookmarks.length)

  const externalToCreatedId = await createImportedLists(parsedLists, rootList.id, deps.createList)
  const pathMap = await createFolderPathMap(parsedBookmarks, rootList.id, deps.createList)
  const bookmarksToStage = parsedBookmarks.map(b => toStagedBookmark(b, rootList.id, externalToCreatedId, pathMap))

  const BATCH_SIZE = 50
  let staged = 0

  for (let i = 0; i < bookmarksToStage.length; i += BATCH_SIZE) {
    const batch = bookmarksToStage.slice(i, i + BATCH_SIZE)
    await deps.stageImportedBookmarks({
      importSessionId: session.id,
      bookmarks: batch,
    })
    staged += batch.length
    onProgress?.(session.id, staged, parsedBookmarks.length)
  }

  // Marks session as "pending" for worker pickup
  await deps.finalizeImportStaging(session.id)

  return {
    counts: {
      successes: 0,
      failures: 0,
      alreadyExisted: 0,
      total: parsedBookmarks.length,
    },
    rootListId: rootList.id,
    importSessionId: session.id,
  }
}
