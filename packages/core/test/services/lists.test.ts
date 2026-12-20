import type { AuthedContext } from '../../src/context/index'
import type { CustomTestContext } from '../test-utils'
import type { zNewBookmarkListSchema } from '@liteuni/litekeep-shared/schemas/lists'
import type { z } from 'zod'
import { bookmarkLists } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { bookmarksService, highlightsService, listsService, rulesService, usersService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

async function createTestBookmark(ctx: AuthedContext) {
  const createdBookmark = await bookmarksService.createBookmark(ctx, {
    type: BookmarkTypes.TEXT,
    text: 'Test bookmark text',
  })
  return createdBookmark.id
}

async function shareList(
  ownerCtx: AuthedContext,
  collaboratorCtx: AuthedContext,
  listId: string,
  role: 'viewer' | 'editor',
) {
  const collaborator = await usersService.whoami(collaboratorCtx)
  const { invitationId } = await listsService.addCollaborator(ownerCtx, {
    listId,
    email: collaborator.email!,
    role,
  })
  await listsService.acceptInvitation(collaboratorCtx, { invitationId })
}

async function getRuleByName(ctx: AuthedContext, name: string) {
  const { rules } = await rulesService.list(ctx)
  return rules.find(rule => rule.name === name)
}

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('lists Service', () => {
  it<CustomTestContext>('create list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const newListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: 'Test List',
      description: 'A test list',
      icon: '📋',
      type: 'manual',
    }

    const createdList = await listsService.create(ctx, newListInput)

    expect(createdList).toMatchObject({
      name: newListInput.name,
      description: newListInput.description,
      icon: newListInput.icon,
      type: newListInput.type,
    })

    const lists = await listsService.list(ctx)
    const listFromList = lists.lists.find(l => l.id === createdList.id)
    expect(listFromList).toBeDefined()
    expect(listFromList?.name).toEqual(newListInput.name)
  })

  it<CustomTestContext>('edit list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdList = await listsService.create(ctx, {
      name: 'Original List',
      description: 'Original description',
      icon: '📋',
      type: 'manual',
    })

    const updatedListInput = {
      listId: createdList.id,
      name: 'Updated List',
      description: 'Updated description',
      icon: '⭐️',
    }
    const updatedList = await listsService.edit(ctx, updatedListInput)

    expect(updatedList.name).toEqual(updatedListInput.name)
    expect(updatedList.description).toEqual(updatedListInput.description)
    expect(updatedList.icon).toEqual(updatedListInput.icon)

    const lists = await listsService.list(ctx)
    const listFromList = lists.lists.find(l => l.id === createdList.id)
    expect(listFromList).toBeDefined()
    expect(listFromList?.name).toEqual(updatedListInput.name)

    await expect(async () => listsService.edit(ctx, { listId: 'non-existent-id', name: 'Fail' })).rejects.toThrow(
      /List not found/,
    )
  })

  describe('previewSmartQuery', () => {
    it<CustomTestContext>('returns the count and the newest titles', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const ids = []
      for (const title of ['First', 'Second', 'Third', 'Fourth']) {
        const bookmark = await bookmarksService.createBookmark(ctx, {
          type: BookmarkTypes.TEXT,
          text: `${title} body`,
          title,
          favourited: true,
        })
        ids.push(bookmark.id)
      }
      await bookmarksService.createBookmark(ctx, {
        type: BookmarkTypes.TEXT,
        text: 'Not a favourite',
      })

      const preview = await listsService.previewSmartQuery(ctx, {
        query: 'is:fav',
      })

      expect(preview.count).toBe(4)
      expect(preview.sample).toHaveLength(3)
      for (const item of preview.sample) {
        expect(ids).toContain(item.id)
        expect(item.title).toEqual(expect.any(String))
      }
    })

    it<CustomTestContext>('falls back to the text of untitled bookmarks', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      await bookmarksService.createBookmark(ctx, {
        type: BookmarkTypes.TEXT,
        text: 'Line one\nLine two',
        favourited: true,
      })

      const preview = await listsService.previewSmartQuery(ctx, {
        query: 'is:fav',
      })

      expect(preview.sample.map(item => item.title)).toEqual(['Line one'])
    })

    it<CustomTestContext>('agrees with the size of a real smart list', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      await bookmarksService.createBookmark(ctx, {
        type: BookmarkTypes.TEXT,
        text: 'Favourite',
        favourited: true,
      })
      const list = await listsService.create(ctx, {
        name: 'Favourites',
        icon: '⭐',
        type: 'smart',
        query: 'is:fav',
      })

      const preview = await listsService.previewSmartQuery(ctx, {
        query: 'is:fav',
      })
      const { stats } = await listsService.stats(ctx)

      expect(preview.count).toBe(stats.get(list.id))
    })

    it<CustomTestContext>("doesn't see other users' bookmarks", async ({ ctxFor }) => {
      await bookmarksService.createBookmark(ctxFor(0), {
        type: BookmarkTypes.TEXT,
        text: "Someone else's",
        favourited: true,
      })

      const preview = await listsService.previewSmartQuery(ctxFor(1), {
        query: 'is:fav',
      })

      expect(preview).toEqual({ count: 0, sample: [] })
    })

    it<CustomTestContext>("rejects queries a smart list can't have", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      await expect(listsService.previewSmartQuery(ctx, { query: 'plain text' })).rejects.toThrow(/not valid/)
      await expect(listsService.previewSmartQuery(ctx, { query: 'is:' })).rejects.toThrow(/not valid/)
    })
  })

  it<CustomTestContext>('merge lists', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmarkId = await createTestBookmark(ctx)

    const sourceList = await listsService.create(ctx, {
      name: 'Source List',
      type: 'manual',
      icon: '📚',
    })
    const targetList = await listsService.create(ctx, {
      name: 'Target List',
      type: 'manual',
      icon: '📖',
    })

    await listsService.addToList(ctx, { listId: sourceList.id, bookmarkId })

    await listsService.merge(ctx, {
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: true,
    })

    const lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === sourceList.id)).toBeUndefined()
    const targetListsOfBookmark = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(targetListsOfBookmark.lists.find(l => l.id === targetList.id)).toBeDefined()

    await expect(async () =>
      listsService.merge(ctx, {
        sourceId: sourceList.id,
        targetId: 'non-existent-id',
        deleteSourceAfterMerge: true,
      }),
    ).rejects.toThrow(/List not found/)
  })

  it<CustomTestContext>("merge doesn't move collaborators' bookmarks", async ({ ctxFor }) => {
    const ownerCtx = ctxFor(0)
    const editorCtx = ctxFor(1)
    const viewerCtx = ctxFor(2)

    const sourceList = await listsService.create(ownerCtx, {
      name: 'Source List',
      type: 'manual',
      icon: '📚',
    })
    const targetList = await listsService.create(ownerCtx, {
      name: 'Target List',
      type: 'manual',
      icon: '📖',
    })
    await shareList(ownerCtx, editorCtx, sourceList.id, 'editor')
    await shareList(ownerCtx, viewerCtx, targetList.id, 'viewer')

    const ownerBookmarkId = await createTestBookmark(ownerCtx)
    const editorBookmarkId = await createTestBookmark(editorCtx)
    await listsService.addToList(ownerCtx, {
      listId: sourceList.id,
      bookmarkId: ownerBookmarkId,
    })
    await listsService.addToList(editorCtx, {
      listId: sourceList.id,
      bookmarkId: editorBookmarkId,
    })

    await listsService.merge(ownerCtx, {
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: true,
    })

    const { bookmarks } = await bookmarksService.getBookmarks(viewerCtx, {
      listId: targetList.id,
    })
    expect(bookmarks.map(b => b.id)).toEqual([ownerBookmarkId])
    await expect(async () => bookmarksService.getBookmark(viewerCtx, { bookmarkId: editorBookmarkId })).rejects.toThrow(
      /Bookmark not found/,
    )
  })

  it<CustomTestContext>("merge a list with only collaborators' bookmarks", async ({ ctxFor }) => {
    const ownerCtx = ctxFor(0)
    const editorCtx = ctxFor(1)

    const sourceList = await listsService.create(ownerCtx, {
      name: 'Source List',
      type: 'manual',
      icon: '📚',
    })
    const targetList = await listsService.create(ownerCtx, {
      name: 'Target List',
      type: 'manual',
      icon: '📖',
    })
    await shareList(ownerCtx, editorCtx, sourceList.id, 'editor')
    await listsService.addToList(editorCtx, {
      listId: sourceList.id,
      bookmarkId: await createTestBookmark(editorCtx),
    })

    await listsService.merge(ownerCtx, {
      sourceId: sourceList.id,
      targetId: targetList.id,
      deleteSourceAfterMerge: false,
    })

    const { bookmarks } = await bookmarksService.getBookmarks(ownerCtx, {
      listId: targetList.id,
    })
    expect(bookmarks).toHaveLength(0)
  })

  it<CustomTestContext>('delete list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdList = await listsService.create(ctx, {
      name: 'List to Delete',
      type: 'manual',
      icon: '📚',
    })

    await listsService.delete(ctx, { listId: createdList.id })

    const lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === createdList.id)).toBeUndefined()

    await expect(async () => listsService.delete(ctx, { listId: 'non-existent-id' })).rejects.toThrow(/List not found/)
  })

  describe('rule cleanup after list deletion', () => {
    it<CustomTestContext>('deletes rules that has only the deleted list in their event', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const list = await listsService.create(ctx, {
        name: 'Deleted List',
        type: 'manual',
        icon: '📚',
      })

      await rulesService.create(ctx, {
        name: 'Only Deleted List Rule',
        description: '',
        enabled: true,
        event: { type: 'addedToList', listIds: [list.id] },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      })

      await listsService.delete(ctx, { listId: list.id })

      expect(await getRuleByName(ctx, 'Only Deleted List Rule')).toBeUndefined()
    })

    it<CustomTestContext>('removes deleted list from multi-list rules', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const deletedList = await listsService.create(ctx, {
        name: 'Deleted List',
        type: 'manual',
        icon: '📚',
      })
      const otherList = await listsService.create(ctx, {
        name: 'Surviving List',
        type: 'manual',
        icon: '📖',
      })

      await rulesService.create(ctx, {
        name: 'Multi List Rule',
        description: '',
        enabled: true,
        event: {
          type: 'addedToList',
          listIds: [deletedList.id, otherList.id],
        },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      })

      await listsService.delete(ctx, { listId: deletedList.id })

      expect(await getRuleByName(ctx, 'Multi List Rule')).toMatchObject({
        event: { type: 'addedToList', listIds: [otherList.id] },
      })
    })

    it<CustomTestContext>('leaves unrelated rules unchanged', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const deletedList = await listsService.create(ctx, {
        name: 'Deleted List',
        type: 'manual',
        icon: '📚',
      })
      const unrelatedList = await listsService.create(ctx, {
        name: 'Unrelated List',
        type: 'manual',
        icon: '📖',
      })

      await rulesService.create(ctx, {
        name: 'Unrelated List Rule',
        description: '',
        enabled: true,
        event: { type: 'addedToList', listIds: [unrelatedList.id] },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      })
      await rulesService.create(ctx, {
        name: 'Bookmark Rule',
        description: '',
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      })

      await listsService.delete(ctx, { listId: deletedList.id })

      expect(await getRuleByName(ctx, 'Unrelated List Rule')).toMatchObject({
        event: { type: 'addedToList', listIds: [unrelatedList.id] },
      })
      expect(await getRuleByName(ctx, 'Bookmark Rule')).toMatchObject({
        event: { type: 'bookmarkAdded' },
      })
    })

    it<CustomTestContext>('cleans up removed-from-list rules', async ({ ctxFor }) => {
      const ctx = ctxFor(0)
      const deletedList = await listsService.create(ctx, {
        name: 'Deleted List',
        type: 'manual',
        icon: '📚',
      })
      const survivingList = await listsService.create(ctx, {
        name: 'Surviving List',
        type: 'manual',
        icon: '📖',
      })

      await rulesService.create(ctx, {
        name: 'Removed From List Rule',
        description: '',
        enabled: true,
        event: {
          type: 'removedFromList',
          listIds: [deletedList.id, survivingList.id],
        },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      })

      await listsService.delete(ctx, { listId: deletedList.id })

      expect(await getRuleByName(ctx, 'Removed From List Rule')).toMatchObject({
        event: { type: 'removedFromList', listIds: [survivingList.id] },
      })
    })
  })

  it<CustomTestContext>('add and remove from list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmarkId = await createTestBookmark(ctx)

    const createdList = await listsService.create(ctx, {
      name: 'Manual List',
      type: 'manual',
      icon: '📚',
    })

    await listsService.addToList(ctx, { listId: createdList.id, bookmarkId })

    const listsOfBookmark = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(listsOfBookmark.lists.find(l => l.id === createdList.id)).toBeDefined()

    await listsService.removeFromList(ctx, {
      listId: createdList.id,
      bookmarkId,
    })

    const updatedListsOfBookmark = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(updatedListsOfBookmark.lists.find(l => l.id === createdList.id)).toBeUndefined()

    const smartList = await listsService.create(ctx, {
      name: 'Smart List',
      type: 'smart',
      query: '#example',
      icon: '📚',
    })
    await expect(async () => listsService.addToList(ctx, { listId: smartList.id, bookmarkId })).rejects.toThrow(
      /Smart lists cannot be added to/,
    )
  })

  it<CustomTestContext>('get and list lists', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const newListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: 'Get Test List',
      type: 'manual',
      icon: '📚',
    }
    const createdList = await listsService.create(ctx, newListInput)

    const getList = await listsService.get(ctx, { listId: createdList.id })
    expect(getList.name).toEqual(newListInput.name)

    const lists = await listsService.list(ctx)
    expect(lists.lists.length).toBeGreaterThan(0)
    expect(lists.lists.find(l => l.id === createdList.id)).toBeDefined()
  })

  it<CustomTestContext>('get lists of bookmark and stats', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmarkId = await createTestBookmark(ctx)

    const createdList = await listsService.create(ctx, {
      name: 'Stats Test List',
      type: 'manual',
      icon: '📚',
    })
    await listsService.addToList(ctx, { listId: createdList.id, bookmarkId })

    const listsOfBookmark = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(listsOfBookmark.lists.length).toBeGreaterThan(0)

    const stats = await listsService.stats(ctx)
    expect(stats.stats.get(createdList.id)).toBeGreaterThan(0)
  })
})

describe('recursive delete', () => {
  it<CustomTestContext>('non-recursive delete (deleteChildren=false)', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const parentList = await listsService.create(ctx, {
      name: 'Parent List',
      type: 'manual',
      icon: '📂',
    })

    const childList = await listsService.create(ctx, {
      name: 'Child List',
      parentId: parentList.id,
      type: 'manual',
      icon: '📄',
    })

    await listsService.delete(ctx, { listId: parentList.id })

    let lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === parentList.id)).toBeUndefined()
    let remainingChild = lists.lists.find(l => l.id === childList.id)
    expect(remainingChild).toBeDefined()
    expect(remainingChild?.parentId).toBeNull()

    const parent2 = await listsService.create(ctx, {
      name: 'Parent List 2',
      type: 'manual',
      icon: '📂',
    })
    const child2 = await listsService.create(ctx, {
      name: 'Child List 2',
      parentId: parent2.id,
      type: 'manual',
      icon: '📄',
    })

    await listsService.delete(ctx, {
      listId: parent2.id,
      deleteChildren: false,
    })

    lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === parent2.id)).toBeUndefined()
    remainingChild = lists.lists.find(l => l.id === child2.id)
    expect(remainingChild).toBeDefined()
    expect(remainingChild?.parentId).toBeNull()
  })

  it<CustomTestContext>('recursive delete with multiple children', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const parentList = await listsService.create(ctx, {
      name: 'Parent List',
      type: 'manual',
      icon: '📂',
    })

    const child1 = await listsService.create(ctx, {
      name: 'Child List 1',
      parentId: parentList.id,
      type: 'manual',
      icon: '📄',
    })
    const child2 = await listsService.create(ctx, {
      name: 'Child List 2',
      parentId: parentList.id,
      type: 'manual',
      icon: '📄',
    })
    const child3 = await listsService.create(ctx, {
      name: 'Child List 3',
      parentId: parentList.id,
      type: 'smart',
      query: 'is:fav',
      icon: '⭐',
    })

    await listsService.delete(ctx, {
      listId: parentList.id,
      deleteChildren: true,
    })

    const lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === parentList.id)).toBeUndefined()
    expect(lists.lists.find(l => l.id === child1.id)).toBeUndefined()
    expect(lists.lists.find(l => l.id === child2.id)).toBeUndefined()
    expect(lists.lists.find(l => l.id === child3.id)).toBeUndefined()
  })

  it<CustomTestContext>('recursive delete preserves bookmarks in deleted lists', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmarkId = await createTestBookmark(ctx)

    const parentList = await listsService.create(ctx, {
      name: 'Parent List',
      type: 'manual',
      icon: '📂',
    })

    const childList = await listsService.create(ctx, {
      name: 'Child List',
      parentId: parentList.id,
      type: 'manual',
      icon: '📄',
    })

    await listsService.addToList(ctx, { listId: childList.id, bookmarkId })

    const listsBeforeDelete = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(listsBeforeDelete.lists.find(l => l.id === childList.id)).toBeDefined()

    await listsService.delete(ctx, {
      listId: parentList.id,
      deleteChildren: true,
    })

    const allLists = await listsService.list(ctx)
    expect(allLists.lists.find(l => l.id === parentList.id)).toBeUndefined()
    expect(allLists.lists.find(l => l.id === childList.id)).toBeUndefined()

    const listsAfterDelete = await listsService.getListsOfBookmark(ctx, {
      bookmarkId,
    })
    expect(listsAfterDelete.lists).toHaveLength(0)

    const bookmark = await bookmarksService.getBookmark(ctx, {
      bookmarkId,
    })
    expect(bookmark).toBeDefined()
    expect(bookmark.id).toBe(bookmarkId)
  })

  it<CustomTestContext>('recursive delete with complex hierarchy', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const root = await listsService.create(ctx, {
      name: 'Root',
      type: 'manual',
      icon: '🌳',
    })
    const listA = await listsService.create(ctx, {
      name: 'List A',
      parentId: root.id,
      type: 'manual',
      icon: '📂',
    })
    const listB = await listsService.create(ctx, {
      name: 'List B',
      parentId: root.id,
      type: 'smart',
      query: 'is:fav',
      icon: '📂',
    })
    const listC = await listsService.create(ctx, {
      name: 'List C',
      parentId: root.id,
      type: 'manual',
      icon: '📂',
    })
    const listD = await listsService.create(ctx, {
      name: 'List D',
      parentId: listA.id,
      type: 'manual',
      icon: '📄',
    })
    const listE = await listsService.create(ctx, {
      name: 'List E',
      parentId: listA.id,
      type: 'smart',
      query: 'is:archived',
      icon: '📄',
    })
    const listF = await listsService.create(ctx, {
      name: 'List F',
      parentId: listB.id,
      type: 'manual',
      icon: '📄',
    })
    const listG = await listsService.create(ctx, {
      name: 'List G',
      parentId: listC.id,
      type: 'manual',
      icon: '📄',
    })
    const listH = await listsService.create(ctx, {
      name: 'List H',
      parentId: listC.id,
      type: 'smart',
      query: 'is:fav',
      icon: '📄',
    })
    const listI = await listsService.create(ctx, {
      name: 'List I',
      parentId: listF.id,
      type: 'manual',
      icon: '📄',
    })

    const allCreatedIds = [
      root.id,
      listA.id,
      listB.id,
      listC.id,
      listD.id,
      listE.id,
      listF.id,
      listG.id,
      listH.id,
      listI.id,
    ]

    await listsService.delete(ctx, { listId: root.id, deleteChildren: true })

    const remainingLists = await listsService.list(ctx)
    allCreatedIds.forEach(id => {
      expect(remainingLists.lists.find(l => l.id === id)).toBeUndefined()
    })
  })

  it<CustomTestContext>('recursive delete edge cases', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const standaloneList = await listsService.create(ctx, {
      name: 'Standalone List',
      type: 'manual',
      icon: '📄',
    })

    await listsService.delete(ctx, {
      listId: standaloneList.id,
      deleteChildren: true,
    })
    let lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === standaloneList.id)).toBeUndefined()

    const parent = await listsService.create(ctx, {
      name: 'Parent',
      type: 'manual',
      icon: '📂',
    })

    const child = await listsService.create(ctx, {
      name: 'Child',
      parentId: parent.id,
      type: 'manual',
      icon: '📄',
    })

    await listsService.delete(ctx, { listId: child.id, deleteChildren: true })
    lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === parent.id)).toBeDefined()
    expect(lists.lists.find(l => l.id === child.id)).toBeUndefined()
  })

  it<CustomTestContext>('partial recursive delete on middle node', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const grandparent = await listsService.create(ctx, {
      name: 'Grandparent',
      type: 'manual',
      icon: '📂',
    })

    const parent = await listsService.create(ctx, {
      name: 'Parent',
      parentId: grandparent.id,
      type: 'manual',
      icon: '📂',
    })

    const child = await listsService.create(ctx, {
      name: 'Child',
      parentId: parent.id,
      type: 'manual',
      icon: '📄',
    })

    await listsService.delete(ctx, {
      listId: parent.id,
      deleteChildren: true,
    })

    const lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === grandparent.id)).toBeDefined()
    expect(lists.lists.find(l => l.id === parent.id)).toBeUndefined()
    expect(lists.lists.find(l => l.id === child.id)).toBeUndefined()
  })
})

describe('list hierarchy validation', () => {
  it<CustomTestContext>('rejects edits that would create a cycle', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const listA = await listsService.create(ctx, {
      name: 'A',
      type: 'manual',
      icon: '📂',
    })
    const listB = await listsService.create(ctx, {
      name: 'B',
      parentId: listA.id,
      type: 'manual',
      icon: '📂',
    })
    const listC = await listsService.create(ctx, {
      name: 'C',
      parentId: listB.id,
      type: 'manual',
      icon: '📂',
    })

    await expect(listsService.edit(ctx, { listId: listA.id, parentId: listB.id })).rejects.toThrow(/descendants/)
    await expect(listsService.edit(ctx, { listId: listA.id, parentId: listC.id })).rejects.toThrow(/descendants/)

    await listsService.edit(ctx, { listId: listC.id, parentId: listA.id })
    const updated = await listsService.get(ctx, { listId: listC.id })
    expect(updated.parentId).toEqual(listA.id)
  })

  it<CustomTestContext>('rejects concurrent moves that would form a cycle', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const listA = await listsService.create(ctx, {
      name: 'A',
      type: 'manual',
      icon: '📂',
    })
    const listB = await listsService.create(ctx, {
      name: 'B',
      type: 'manual',
      icon: '📂',
    })

    const results = await Promise.allSettled([
      listsService.edit(ctx, { listId: listA.id, parentId: listB.id }),
      listsService.edit(ctx, { listId: listB.id, parentId: listA.id }),
    ])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1)
  })

  it<CustomTestContext>('rejects parents owned by other users', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)
    const otherList = await listsService.create(ctx1, {
      name: "Other user's list",
      type: 'manual',
      icon: '📂',
    })

    await expect(
      listsService.create(ctx0, {
        name: 'Child',
        parentId: otherList.id,
        type: 'manual',
        icon: '📂',
      }),
    ).rejects.toThrow(/Parent list not found/)

    const ownList = await listsService.create(ctx0, {
      name: 'Own',
      type: 'manual',
      icon: '📂',
    })
    await expect(listsService.edit(ctx0, { listId: ownList.id, parentId: otherList.id })).rejects.toThrow(
      /Parent list not found/,
    )

    await shareList(ctx1, ctx0, otherList.id, 'editor')
    await expect(listsService.edit(ctx0, { listId: ownList.id, parentId: otherList.id })).rejects.toThrow(
      /Parent list not found/,
    )
  })

  it<CustomTestContext>('keeps lists with legacy parent links editable', async ({ ctxFor, db }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)
    const otherList = await listsService.create(ctx1, {
      name: "Other user's list",
      type: 'manual',
      icon: '📂',
    })
    const child = await listsService.create(ctx0, {
      name: 'Child',
      type: 'manual',
      icon: '📂',
    })
    await db.update(bookmarkLists).set({ parentId: otherList.id }).where(eq(bookmarkLists.id, child.id))

    const updated = await listsService.edit(ctx0, {
      listId: child.id,
      name: 'Renamed',
      parentId: otherList.id,
    })
    expect(updated.name).toEqual('Renamed')
  })

  it<CustomTestContext>('recursive delete terminates on pre-existing cycles', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)

    const listA = await listsService.create(ctx, {
      name: 'A',
      type: 'manual',
      icon: '📂',
    })
    const listB = await listsService.create(ctx, {
      name: 'B',
      parentId: listA.id,
      type: 'manual',
      icon: '📂',
    })
    await db.update(bookmarkLists).set({ parentId: listB.id }).where(eq(bookmarkLists.id, listA.id))

    await listsService.delete(ctx, { listId: listA.id, deleteChildren: true })

    const lists = await listsService.list(ctx)
    expect(lists.lists.find(l => l.id === listA.id)).toBeUndefined()
    expect(lists.lists.find(l => l.id === listB.id)).toBeUndefined()
  })
})

describe('smart list qualifiers', () => {
  it<CustomTestContext>('smart list applies note and highlight qualifiers per user', async ({ ctxFor }) => {
    const ownerCtx = ctxFor(0)
    const otherCtx = ctxFor(1)

    const withNote = await bookmarksService.createBookmark(ownerCtx, {
      type: BookmarkTypes.TEXT,
      text: 'Bookmark with a note',
      note: 'Owner note',
    })
    await bookmarksService.createBookmark(ownerCtx, {
      type: BookmarkTypes.TEXT,
      text: 'Bookmark with an empty note',
      note: '',
    })
    const withHighlight = await bookmarksService.createBookmark(ownerCtx, {
      type: BookmarkTypes.LINK,
      url: 'https://example.com/owner-highlight',
    })
    await highlightsService.create(ownerCtx, {
      bookmarkId: withHighlight.id,
      startOffset: 0,
      endOffset: 4,
      color: 'yellow',
      text: 'Test highlight',
      note: '',
    })

    await bookmarksService.createBookmark(otherCtx, {
      type: BookmarkTypes.TEXT,
      text: "Other user's bookmark with a note",
      note: 'Other user note',
    })
    const otherWithHighlight = await bookmarksService.createBookmark(otherCtx, {
      type: BookmarkTypes.LINK,
      url: 'https://example.com/other-highlight',
    })
    await highlightsService.create(otherCtx, {
      bookmarkId: otherWithHighlight.id,
      startOffset: 0,
      endOffset: 4,
      color: 'yellow',
      text: "Other user's highlight",
      note: '',
    })

    const smartList = await listsService.create(ownerCtx, {
      name: 'Notes or highlights',
      type: 'smart',
      query: 'has:notes or has:highlights',
      icon: '📝',
    })

    const result = await bookmarksService.getBookmarks(ownerCtx, {
      listId: smartList.id,
    })

    expect(result.bookmarks.map(bookmark => bookmark.id).sort()).toEqual([withNote.id, withHighlight.id].sort())
  })
})

describe('nested smart lists', () => {
  it<CustomTestContext>('smart list can reference another smart list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark1 = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Favourited bookmark',
    })
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark1.id,
      favourited: true,
    })

    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Non-favourited bookmark',
    })

    await listsService.create(ctx, {
      name: 'Favourites',
      type: 'smart',
      query: 'is:fav',
      icon: '⭐',
    })

    const smartListB = await listsService.create(ctx, {
      name: 'From Favourites',
      type: 'smart',
      query: 'list:Favourites',
      icon: '📋',
    })

    const bookmarksInSmartListB = await bookmarksService.getBookmarks(ctx, {
      listId: smartListB.id,
    })

    expect(bookmarksInSmartListB.bookmarks.length).toBe(1)
    expect(bookmarksInSmartListB.bookmarks[0].id).toBe(bookmark1.id)

    expect(bookmarksInSmartListB.bookmarks.find(b => b.id === bookmark2.id)).toBeUndefined()
  })

  it<CustomTestContext>('nested smart lists with multiple levels', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Archived bookmark',
    })
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark.id,
      archived: true,
    })

    await listsService.create(ctx, {
      name: 'Archived',
      type: 'smart',
      query: 'is:archived',
      icon: '📦',
    })

    await listsService.create(ctx, {
      name: 'Level1',
      type: 'smart',
      query: 'list:Archived',
      icon: '1️⃣',
    })

    const smartListC = await listsService.create(ctx, {
      name: 'Level2',
      type: 'smart',
      query: 'list:Level1',
      icon: '2️⃣',
    })

    const bookmarksInSmartListC = await bookmarksService.getBookmarks(ctx, {
      listId: smartListC.id,
    })

    expect(bookmarksInSmartListC.bookmarks.length).toBe(1)
    expect(bookmarksInSmartListC.bookmarks[0].id).toBe(bookmark.id)
  })

  it<CustomTestContext>('smart list with inverse reference to another smart list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const favouritedBookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Favourited bookmark',
    })
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: favouritedBookmark.id,
      favourited: true,
    })

    const normalBookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Normal bookmark',
    })

    await listsService.create(ctx, {
      name: 'Favourites',
      type: 'smart',
      query: 'is:fav',
      icon: '⭐',
    })

    const notInFavourites = await listsService.create(ctx, {
      name: 'Not In Favourites',
      type: 'smart',
      query: '-list:Favourites',
      icon: '❌',
    })

    const bookmarksNotInFav = await bookmarksService.getBookmarks(ctx, {
      listId: notInFavourites.id,
    })

    expect(bookmarksNotInFav.bookmarks.length).toBe(1)
    expect(bookmarksNotInFav.bookmarks[0].id).toBe(normalBookmark.id)
  })

  it<CustomTestContext>('circular reference between smart lists returns empty', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Test bookmark',
    })
    await bookmarksService.updateBookmark(ctx, {
      bookmarkId: bookmark.id,
      favourited: true,
    })

    const smartListA = await listsService.create(ctx, {
      name: 'ListA',
      type: 'smart',
      query: 'list:ListB',
      icon: '🅰️',
    })

    await listsService.create(ctx, {
      name: 'ListB',
      type: 'smart',
      query: 'list:ListA',
      icon: '🅱️',
    })

    const bookmarksInListA = await bookmarksService.getBookmarks(ctx, {
      listId: smartListA.id,
    })

    expect(bookmarksInListA.bookmarks.length).toBe(0)
  })

  it<CustomTestContext>('self-referencing smart list returns empty', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Test bookmark',
    })

    const selfRefList = await listsService.create(ctx, {
      name: 'SelfRef',
      type: 'smart',
      query: 'list:SelfRef',
      icon: '🔄',
    })

    const bookmarks = await bookmarksService.getBookmarks(ctx, {
      listId: selfRefList.id,
    })

    expect(bookmarks.bookmarks.length).toBe(0)
  })

  it<CustomTestContext>('three-way circular reference returns empty', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Test bookmark',
    })

    const listA = await listsService.create(ctx, {
      name: 'CircularA',
      type: 'smart',
      query: 'list:CircularB',
      icon: '🅰️',
    })

    await listsService.create(ctx, {
      name: 'CircularB',
      type: 'smart',
      query: 'list:CircularC',
      icon: '🅱️',
    })

    await listsService.create(ctx, {
      name: 'CircularC',
      type: 'smart',
      query: 'list:CircularA',
      icon: '©️',
    })

    const bookmarksInListA = await bookmarksService.getBookmarks(ctx, {
      listId: listA.id,
    })

    expect(bookmarksInListA.bookmarks.length).toBe(0)
  })

  it<CustomTestContext>('smart list traversal above max visited lists returns empty', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Depth test bookmark',
    })

    const manualList = await listsService.create(ctx, {
      name: 'DepthBaseManual',
      type: 'manual',
      icon: '📋',
    })
    await listsService.addToList(ctx, {
      listId: manualList.id,
      bookmarkId: bookmark.id,
    })

    const maxVisitedLists = 30
    const overLimitChainLength = maxVisitedLists + 1

    for (let i = overLimitChainLength; i >= 2; i--) {
      await listsService.create(ctx, {
        name: `DepthL${i}`,
        type: 'smart',
        query: i === overLimitChainLength ? 'list:DepthBaseManual' : `list:DepthL${i + 1}`,
        icon: 'D',
      })
    }

    const depthRoot = await listsService.create(ctx, {
      name: 'DepthL1',
      type: 'smart',
      query: 'list:DepthL2',
      icon: 'D',
    })

    const bookmarksInRoot = await bookmarksService.getBookmarks(ctx, {
      listId: depthRoot.id,
    })

    expect(bookmarksInRoot.bookmarks.length).toBe(0)
  })

  it<CustomTestContext>('smart list references non-existent list returns empty', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Test bookmark',
    })

    const smartList = await listsService.create(ctx, {
      name: 'RefNonExistent',
      type: 'smart',
      query: 'list:NonExistentList',
      icon: '❓',
    })

    const bookmarks = await bookmarksService.getBookmarks(ctx, {
      listId: smartList.id,
    })

    expect(bookmarks.bookmarks.length).toBe(0)
  })

  it<CustomTestContext>('smart list can reference manual list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const bookmark1 = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Bookmark in manual list',
    })
    const bookmark2 = await bookmarksService.createBookmark(ctx, {
      type: BookmarkTypes.TEXT,
      text: 'Bookmark not in list',
    })

    const manualList = await listsService.create(ctx, {
      name: 'ManualList',
      type: 'manual',
      icon: '📋',
    })
    await listsService.addToList(ctx, {
      listId: manualList.id,
      bookmarkId: bookmark1.id,
    })

    const smartList = await listsService.create(ctx, {
      name: 'SmartRefManual',
      type: 'smart',
      query: 'list:ManualList',
      icon: '🔗',
    })

    const bookmarksInSmartList = await bookmarksService.getBookmarks(ctx, {
      listId: smartList.id,
    })

    expect(bookmarksInSmartList.bookmarks.length).toBe(1)
    expect(bookmarksInSmartList.bookmarks[0].id).toBe(bookmark1.id)

    expect(bookmarksInSmartList.bookmarks.find(b => b.id === bookmark2.id)).toBeUndefined()
  })
})
