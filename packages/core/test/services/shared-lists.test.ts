import type { AuthedContext } from '../../src/context/index'
import type { CustomTestContext } from '../test-utils'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  bookmarksService,
  highlightsService,
  listsService,
  publicBookmarksService,
  usersService,
} from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

async function addAndAcceptCollaborator(
  ownerCtx: AuthedContext,
  collaboratorCtx: AuthedContext,
  listId: string,
  role: 'viewer' | 'editor',
) {
  const collaboratorUser = await usersService.whoami(collaboratorCtx)
  const { invitationId } = await listsService.addCollaborator(ownerCtx, {
    listId,
    email: collaboratorUser.email!,
    role,
  })
  await listsService.acceptInvitation(collaboratorCtx, { invitationId })
}

describe('shared Lists', () => {
  describe('list Collaboration Management', () => {
    it<CustomTestContext>('should allow owner to add a collaborator by email', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test Shared List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const collaboratorEmail = collaboratorUser.email!

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const { collaborators, owner } = await listsService.getCollaborators(ownerCtx, { listId: list.id })

      expect(collaborators).toHaveLength(1)
      expect(collaborators[0].user.email).toBe(collaboratorEmail)
      expect(collaborators[0].role).toBe('viewer')

      const ownerUser = await usersService.whoami(ownerCtx)
      expect(owner).toBeDefined()
      expect(owner?.email).toBe(ownerUser.email)
    })

    it<CustomTestContext>('should not allow adding owner as collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const ownerUser = await usersService.whoami(ownerCtx)

      await expect(
        listsService.addCollaborator(ownerCtx, {
          listId: list.id,
          email: ownerUser.email!,
          role: 'viewer',
        }),
      ).rejects.toThrow('Cannot add the list owner as a collaborator')
    })

    it<CustomTestContext>('should match collaborator email case-insensitively', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: `  ${collaboratorUser.email!.toUpperCase()} `,
        role: 'viewer',
      })

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })
    })

    it<CustomTestContext>('should not allow adding duplicate collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await expect(
        listsService.addCollaborator(ownerCtx, {
          listId: list.id,
          email: collaboratorEmail,
          role: 'editor',
        }),
      ).rejects.toThrow('User already has a pending invitation for this list')

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      await expect(
        listsService.addCollaborator(ownerCtx, {
          listId: list.id,
          email: collaboratorEmail,
          role: 'editor',
        }),
      ).rejects.toThrow('User is already a collaborator on this list')
    })

    it<CustomTestContext>('should allow owner to update collaborator role', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await listsService.updateCollaboratorRole(ownerCtx, {
        listId: list.id,
        userId: collaboratorUser.id,
        role: 'editor',
      })

      const { collaborators, owner } = await listsService.getCollaborators(ownerCtx, { listId: list.id })

      expect(collaborators[0].role).toBe('editor')
      expect(owner).toBeDefined()
    })

    it<CustomTestContext>('should allow owner to remove collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await listsService.removeCollaborator(ownerCtx, {
        listId: list.id,
        userId: collaboratorUser.id,
      })

      const { collaborators, owner } = await listsService.getCollaborators(ownerCtx, { listId: list.id })

      expect(collaborators).toHaveLength(0)
      expect(owner).toBeDefined()
    })

    it<CustomTestContext>('should include owner information in getCollaborators response', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const ownerUser = await usersService.whoami(ownerCtx)

      const { collaborators, owner } = await listsService.getCollaborators(ownerCtx, { listId: list.id })

      expect(owner).toBeDefined()
      expect(owner?.id).toBe(ownerUser.id)
      expect(owner?.name).toBe(ownerUser.name)
      expect(owner?.email).toBe(ownerUser.email)
      expect(collaborators).toHaveLength(0)
    })

    it<CustomTestContext>("should remove collaborator's bookmarks when they are removed", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const ownerBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: ownerBookmark.id,
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const collabBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: collabBookmark.id,
      })

      const bookmarksBefore = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })
      expect(bookmarksBefore.bookmarks).toHaveLength(2)

      await listsService.removeCollaborator(ownerCtx, {
        listId: list.id,
        userId: collaboratorUser.id,
      })

      const bookmarksAfter = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })
      expect(bookmarksAfter.bookmarks).toHaveLength(1)
      expect(bookmarksAfter.bookmarks[0].id).toBe(ownerBookmark.id)

      const collabBookmarkStillExists = await bookmarksService.getBookmark(collaboratorCtx, {
        bookmarkId: collabBookmark.id,
      })
      expect(collabBookmarkStillExists.id).toBe(collabBookmark.id)
    })

    it<CustomTestContext>('should allow collaborator to leave list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await listsService.leaveList(collaboratorCtx, { listId: list.id })

      const { collaborators, owner } = await listsService.getCollaborators(ownerCtx, { listId: list.id })

      expect(collaborators).toHaveLength(0)
      expect(owner).toBeDefined()

      const { lists: allLists } = await listsService.list(collaboratorCtx)
      const sharedLists = allLists.filter(l => l.userRole === 'viewer' || l.userRole === 'editor')
      expect(sharedLists.find(l => l.id === list.id)).toBeUndefined()
    })

    it<CustomTestContext>("should remove collaborator's bookmarks when they leave list", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const ownerBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: ownerBookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const collabBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: collabBookmark.id,
      })

      const bookmarksBefore = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })
      expect(bookmarksBefore.bookmarks).toHaveLength(2)

      await listsService.leaveList(collaboratorCtx, { listId: list.id })

      const bookmarksAfter = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })
      expect(bookmarksAfter.bookmarks).toHaveLength(1)
      expect(bookmarksAfter.bookmarks[0].id).toBe(ownerBookmark.id)

      const collabBookmarkStillExists = await bookmarksService.getBookmark(collaboratorCtx, {
        bookmarkId: collabBookmark.id,
      })
      expect(collabBookmarkStillExists.id).toBe(collabBookmark.id)
    })

    it<CustomTestContext>('should not allow owner to leave their own list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      await expect(listsService.leaveList(ownerCtx, { listId: list.id })).rejects.toThrow(
        'List owners cannot leave their own list. Delete the list instead.',
      )
    })

    it<CustomTestContext>('should not allow non-collaborator to manage collaborators', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const thirdUserCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const thirdUser = await usersService.whoami(thirdUserCtx)

      await expect(
        listsService.addCollaborator(thirdUserCtx, {
          listId: list.id,
          email: thirdUser.email!,
          role: 'viewer',
        }),
      ).rejects.toThrow('List not found')
    })
  })

  describe('list Access and Visibility', () => {
    it<CustomTestContext>('should show shared list in list endpoint', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const { lists: allLists } = await listsService.list(collaboratorCtx)
      const sharedLists = allLists.filter(l => l.userRole === 'viewer' || l.userRole === 'editor')

      expect(sharedLists).toHaveLength(1)
      expect(sharedLists[0].id).toBe(list.id)
      expect(sharedLists[0].name).toBe('Shared List')
    })

    it<CustomTestContext>('should allow collaborator to get list details', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const retrievedList = await listsService.get(collaboratorCtx, {
        listId: list.id,
      })

      expect(retrievedList.id).toBe(list.id)
      expect(retrievedList.name).toBe('Shared List')
      expect(retrievedList.userRole).toBe('viewer')
    })

    it<CustomTestContext>('should not allow non-collaborator to access list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Private List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await expect(listsService.get(thirdUserCtx, { listId: list.id })).rejects.toThrow('List not found')
    })

    it<CustomTestContext>('should show correct userRole for owner', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'My List',
        icon: '📚',
        type: 'manual',
      })

      const retrievedList = await listsService.get(ownerCtx, {
        listId: list.id,
      })

      expect(retrievedList.userRole).toBe('owner')
    })

    it<CustomTestContext>('should show correct userRole for editor', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const retrievedList = await listsService.get(collaboratorCtx, {
        listId: list.id,
      })

      expect(retrievedList.userRole).toBe('editor')
    })
  })

  describe('bookmark Access in Shared Lists', () => {
    it<CustomTestContext>('should allow collaborator to view bookmarks in shared list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const bookmarks = await bookmarksService.getBookmarks(collaboratorCtx, {
        listId: list.id,
      })

      expect(bookmarks.bookmarks).toHaveLength(1)
      expect(bookmarks.bookmarks[0].id).toBe(bookmark.id)
    })

    it<CustomTestContext>('should hide owner-specific bookmark state from collaborators', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await bookmarksService.updateBookmark(ownerCtx, {
        bookmarkId: bookmark.id,
        archived: true,
        favourited: true,
        note: 'Private note',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const ownerView = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })

      const collaboratorView = await bookmarksService.getBookmarks(collaboratorCtx, { listId: list.id })

      const ownerBookmark = ownerView.bookmarks.find(b => b.id === bookmark.id)
      expect(ownerBookmark?.favourited).toBe(true)
      expect(ownerBookmark?.archived).toBe(true)
      expect(ownerBookmark?.note).toBe('Private note')

      const collaboratorBookmark = collaboratorView.bookmarks.find(b => b.id === bookmark.id)
      expect(collaboratorBookmark?.favourited).toBe(false)
      expect(collaboratorBookmark?.archived).toBe(false)
      expect(collaboratorBookmark?.note).toBeNull()
    })

    it<CustomTestContext>("should hide the owner's highlight notes from collaborators", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })
      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark with a highlight',
      })
      await highlightsService.create(ownerCtx, {
        bookmarkId: bookmark.id,
        startOffset: 0,
        endOffset: 6,
        color: 'yellow',
        text: 'Shared',
        note: 'Private highlight note',
      })
      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })
      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const ownerView = await highlightsService.getForBookmark(ownerCtx, {
        bookmarkId: bookmark.id,
      })
      expect(ownerView.highlights).toHaveLength(1)
      expect(ownerView.highlights[0].note).toBe('Private highlight note')

      const collaboratorView = await highlightsService.getForBookmark(collaboratorCtx, { bookmarkId: bookmark.id })
      expect(collaboratorView.highlights).toHaveLength(1)
      expect(collaboratorView.highlights[0].text).toBe('Shared')
      expect(collaboratorView.highlights[0].note).toBeNull()
    })

    it<CustomTestContext>("should only filter on the caller's own archived/favourited state", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })
      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const ownerBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's archived favourite",
      })
      await bookmarksService.updateBookmark(ownerCtx, {
        bookmarkId: ownerBookmark.id,
        archived: true,
        favourited: true,
      })
      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: ownerBookmark.id,
      })

      const collaboratorBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's archived bookmark",
      })
      await bookmarksService.updateBookmark(collaboratorCtx, {
        bookmarkId: collaboratorBookmark.id,
        archived: true,
      })
      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: collaboratorBookmark.id,
      })

      const ids = async (ctx: AuthedContext, filter: { archived?: boolean; favourited?: boolean }) =>
        (
          await bookmarksService.getBookmarks(ctx, {
            listId: list.id,
            ...filter,
          })
        ).bookmarks
          .map(b => b.id)
          .sort()

      expect(await ids(collaboratorCtx, { favourited: true })).toEqual([])
      expect(await ids(collaboratorCtx, { archived: true })).toEqual([collaboratorBookmark.id])
      expect(await ids(collaboratorCtx, { archived: false })).toEqual([ownerBookmark.id])

      expect(await ids(ownerCtx, { favourited: true })).toEqual([ownerBookmark.id])
      expect(await ids(ownerCtx, { archived: true })).toEqual([ownerBookmark.id])
      expect(await ids(ownerCtx, { archived: false })).toEqual([collaboratorBookmark.id])
    })

    it<CustomTestContext>('should allow collaborator to view individual shared bookmark', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const response = await bookmarksService.getBookmark(collaboratorCtx, {
        bookmarkId: bookmark.id,
      })

      expect(response.id).toBe(bookmark.id)
    })

    it<CustomTestContext>("should not show shared bookmarks on collaborator's homepage", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const sharedBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: sharedBookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const ownBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: 'My own bookmark',
      })

      const allBookmarks = await bookmarksService.getBookmarks(collaboratorCtx, {})

      expect(allBookmarks.bookmarks).toHaveLength(1)
      expect(allBookmarks.bookmarks[0].id).toBe(ownBookmark.id)
    })

    it<CustomTestContext>('should not allow non-collaborator to access shared bookmark', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await expect(
        bookmarksService.getBookmark(thirdUserCtx, {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('Bookmark not found')
    })

    it<CustomTestContext>('should show all bookmarks in shared list regardless of owner', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const ownerBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: ownerBookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const collabBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: collabBookmark.id,
      })

      const ownerView = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })

      const collabView = await bookmarksService.getBookmarks(collaboratorCtx, {
        listId: list.id,
      })

      expect(ownerView.bookmarks).toHaveLength(2)
      expect(collabView.bookmarks).toHaveLength(2)
    })
  })

  describe('public Shared Lists', () => {
    it<CustomTestContext>('should show collaborator bookmarks in a public list', async ({ ctxFor, unauthedCtx }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Public Shared List',
        icon: '📚',
        type: 'manual',
      })

      const ownerBookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: ownerBookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const collabBookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: collabBookmark.id,
      })

      await listsService.edit(ownerCtx, {
        listId: list.id,
        public: true,
      })

      const publicView = await publicBookmarksService.getPublicBookmarksInList(unauthedCtx(), { listId: list.id })

      expect(publicView.list.numItems).toBe(2)
      expect(publicView.bookmarks.map(b => b.id).sort()).toEqual([ownerBookmark.id, collabBookmark.id].sort())
    })
  })

  describe('bookmark Editing Permissions', () => {
    it<CustomTestContext>('should not allow viewer to add bookmarks to list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const bookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: 'My bookmark',
      })

      await expect(
        listsService.addToList(collaboratorCtx, {
          listId: list.id,
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('User is not allowed to edit this list')
    })

    it<CustomTestContext>('should allow editor to add bookmarks to list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const bookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: 'My bookmark',
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const bookmarks = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })

      expect(bookmarks.bookmarks).toHaveLength(1)
      expect(bookmarks.bookmarks[0].id).toBe(bookmark.id)
    })

    it<CustomTestContext>('should not allow viewer to remove bookmarks from list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Test bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await expect(
        listsService.removeFromList(collaboratorCtx, {
          listId: list.id,
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('User is not allowed to edit this list')
    })

    it<CustomTestContext>('should allow editor to remove bookmarks from list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Test bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await listsService.removeFromList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const bookmarks = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })

      expect(bookmarks.bookmarks).toHaveLength(0)
    })

    it<CustomTestContext>("should not allow collaborator to edit bookmark they don't own", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await expect(
        bookmarksService.updateBookmark(collaboratorCtx, {
          bookmarkId: bookmark.id,
          title: 'Modified title',
        }),
      ).rejects.toThrow('User is not allowed to access resource')
    })

    it<CustomTestContext>("should not allow collaborator to delete bookmark they don't own", async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await expect(
        bookmarksService.deleteBookmark(collaboratorCtx, {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('User is not allowed to access resource')
    })
  })

  describe('list Management Permissions', () => {
    it<CustomTestContext>('should not allow collaborator to edit list metadata', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await expect(
        listsService.edit(collaboratorCtx, {
          listId: list.id,
          name: 'Modified Name',
        }),
      ).rejects.toThrow('User is not allowed to manage this list')
    })

    it<CustomTestContext>('should not allow collaborator to delete list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await expect(listsService.delete(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'User is not allowed to manage this list',
      )
    })

    it<CustomTestContext>('should not allow collaborator to manage other collaborators', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const thirdUserEmail = (await usersService.whoami(thirdUserCtx)).email!

      await expect(
        listsService.addCollaborator(collaboratorCtx, {
          listId: list.id,
          email: thirdUserEmail,
          role: 'viewer',
        }),
      ).rejects.toThrow('User is not allowed to manage this list')
    })

    it<CustomTestContext>('should only allow collaborators to view collaborator list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const { collaborators, owner } = await listsService.getCollaborators(collaboratorCtx, { listId: list.id })

      expect(collaborators).toHaveLength(1)
      expect(owner).toBeDefined()

      await expect(listsService.getCollaborators(thirdUserCtx, { listId: list.id })).rejects.toThrow('List not found')
    })
  })

  describe('access After Removal', () => {
    it<CustomTestContext>('should revoke access after removing collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Shared bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const bookmarksBefore = await bookmarksService.getBookmarks(collaboratorCtx, { listId: list.id })
      expect(bookmarksBefore.bookmarks).toHaveLength(1)

      const bookmarkBefore = await bookmarksService.getBookmark(collaboratorCtx, { bookmarkId: bookmark.id })
      expect(bookmarkBefore.id).toBe(bookmark.id)

      await listsService.removeCollaborator(ownerCtx, {
        listId: list.id,
        userId: collaboratorUser.id,
      })

      await expect(bookmarksService.getBookmarks(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'List not found',
      )

      await expect(
        bookmarksService.getBookmark(collaboratorCtx, {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('Bookmark not found')
    })

    it<CustomTestContext>('should revoke access after leaving list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await listsService.leaveList(collaboratorCtx, { listId: list.id })

      await expect(listsService.get(collaboratorCtx, { listId: list.id })).rejects.toThrow('List not found')
    })
  })

  describe('smart Lists', () => {
    it<CustomTestContext>('should not allow adding collaborators to smart lists', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Smart List',
        icon: '🔍',
        type: 'smart',
        query: 'is:fav',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      await expect(
        listsService.addCollaborator(ownerCtx, {
          listId: list.id,
          email: collaboratorEmail,
          role: 'viewer',
        }),
      ).rejects.toThrow('Only manual lists can have collaborators')
    })
  })

  describe('list Operations Privacy', () => {
    it<CustomTestContext>('should not allow collaborator to merge lists', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list1 = await listsService.create(ownerCtx, {
        name: 'List 1',
        icon: '📚',
        type: 'manual',
      })

      const list2 = await listsService.create(ownerCtx, {
        name: 'List 2',
        icon: '📖',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list1.id, 'editor')
      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list2.id, 'editor')

      await expect(
        listsService.merge(collaboratorCtx, {
          sourceId: list1.id,
          targetId: list2.id,
          deleteSourceAfterMerge: false,
        }),
      ).rejects.toThrow('User is not allowed to manage this list')
    })

    it<CustomTestContext>('should not allow collaborator to access RSS token operations', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      await expect(listsService.regenRssToken(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'User is not allowed to manage this list',
      )

      await expect(listsService.getRssToken(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'User is not allowed to manage this list',
      )

      await listsService.regenRssToken(ownerCtx, { listId: list.id })

      await expect(listsService.clearRssToken(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'User is not allowed to manage this list',
      )
    })

    it<CustomTestContext>("should not allow collaborator to access getListsOfBookmark for bookmark they don't own", async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await expect(
        listsService.getListsOfBookmark(collaboratorCtx, {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('User is not allowed to access resource')
    })

    it<CustomTestContext>('should allow collaborator to use getListsOfBookmark for their own bookmarks in shared lists', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const bookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Collaborator's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const { lists } = await listsService.getListsOfBookmark(collaboratorCtx, {
        bookmarkId: bookmark.id,
      })

      expect(lists).toHaveLength(1)
      expect(lists[0].id).toBe(list.id)
      expect(lists[0].userRole).toBe('editor')
      expect(lists[0].hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should show hasCollaborators=true for owner when their bookmark is in a list with collaborators', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const { lists } = await listsService.getListsOfBookmark(ownerCtx, {
        bookmarkId: bookmark.id,
      })

      expect(lists).toHaveLength(1)
      expect(lists[0].id).toBe(list.id)
      expect(lists[0].userRole).toBe('owner')
      expect(lists[0].hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should show hasCollaborators=false for owner when their bookmark is in a list without collaborators', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'Private List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Owner's bookmark",
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const { lists } = await listsService.getListsOfBookmark(ownerCtx, {
        bookmarkId: bookmark.id,
      })

      expect(lists).toHaveLength(1)
      expect(lists[0].id).toBe(list.id)
      expect(lists[0].userRole).toBe('owner')
      expect(lists[0].hasCollaborators).toBe(false)
    })

    it<CustomTestContext>('should include shared lists in stats', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark1 = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Bookmark 1',
      })
      const bookmark2 = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Bookmark 2',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark1.id,
      })
      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark2.id,
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const { stats } = await listsService.stats(collaboratorCtx)

      expect(stats.get(list.id)).toBe(2)
    })

    it<CustomTestContext>('should allow editor to add their own bookmark to shared list via addToList', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const bookmark = await bookmarksService.createBookmark(collaboratorCtx, {
        type: BookmarkTypes.TEXT,
        text: "Editor's bookmark",
      })

      await listsService.addToList(collaboratorCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const bookmarks = await bookmarksService.getBookmarks(ownerCtx, {
        listId: list.id,
      })

      expect(bookmarks.bookmarks).toHaveLength(1)
      expect(bookmarks.bookmarks[0].id).toBe(bookmark.id)
    })

    it<CustomTestContext>('should not allow viewer to add their own bookmark to shared list via addToList', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const viewerCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, viewerCtx, list.id, 'viewer')

      const bookmark = await bookmarksService.createBookmark(viewerCtx, {
        type: BookmarkTypes.TEXT,
        text: "Viewer's bookmark",
      })

      await expect(
        listsService.addToList(viewerCtx, {
          listId: list.id,
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow()
    })

    it<CustomTestContext>("should not allow editor to add someone else's bookmark to shared list", async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const editorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, editorCtx, list.id, 'editor')

      const bookmark = await bookmarksService.createBookmark(thirdUserCtx, {
        type: BookmarkTypes.TEXT,
        text: "Someone else's bookmark",
      })

      await expect(
        listsService.addToList(editorCtx, {
          listId: list.id,
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow(/Bookmark not found/)
    })

    it<CustomTestContext>('should not allow collaborator to update list metadata fields', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const editorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, editorCtx, list.id, 'editor')

      await expect(
        listsService.edit(editorCtx, {
          listId: list.id,
          name: 'Modified Name',
        }),
      ).rejects.toThrow()

      await expect(
        listsService.edit(editorCtx, {
          listId: list.id,
          public: true,
        }),
      ).rejects.toThrow()
    })
  })

  describe('hasCollaborators Field', () => {
    it<CustomTestContext>('should be false for newly created list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)

      const list = await listsService.create(ownerCtx, {
        name: 'New List',
        icon: '📚',
        type: 'manual',
      })

      expect(list.hasCollaborators).toBe(false)
    })

    it<CustomTestContext>('should be true for owner after adding a collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const updatedList = await listsService.get(ownerCtx, {
        listId: list.id,
      })

      expect(updatedList.hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should be true for collaborator viewing shared list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const sharedList = await listsService.get(collaboratorCtx, {
        listId: list.id,
      })

      expect(sharedList.hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should be false for owner after removing all collaborators', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      await listsService.removeCollaborator(ownerCtx, {
        listId: list.id,
        userId: collaboratorUser.id,
      })

      const updatedList = await listsService.get(ownerCtx, {
        listId: list.id,
      })

      expect(updatedList.hasCollaborators).toBe(false)
    })

    it<CustomTestContext>('should show correct value in lists.list() endpoint', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list1 = await listsService.create(ownerCtx, {
        name: 'Private List',
        icon: '🔒',
        type: 'manual',
      })

      const list2 = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list2.id, 'viewer')

      const { lists } = await listsService.list(ownerCtx)

      const privateList = lists.find(l => l.id === list1.id)
      const sharedList = lists.find(l => l.id === list2.id)

      expect(privateList?.hasCollaborators).toBe(false)
      expect(sharedList?.hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should show true for collaborator in lists.list() endpoint', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Shared List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const { lists } = await listsService.list(collaboratorCtx)

      const sharedList = lists.find(l => l.id === list.id)

      expect(sharedList?.hasCollaborators).toBe(true)
      expect(sharedList?.userRole).toBe('editor')
    })
  })

  describe('list Invitations', () => {
    it<CustomTestContext>('should create pending invitation when adding collaborator', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(1)
      expect(pendingInvitations[0].listId).toBe(list.id)
      expect(pendingInvitations[0].role).toBe('viewer')
    })

    it<CustomTestContext>('should allow collaborator to accept invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      expect(collaborators).toHaveLength(1)
      expect(collaborators[0].user.email).toBe(collaboratorEmail)
      expect(collaborators[0].status).toBe('accepted')

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(0)
    })

    it<CustomTestContext>('should allow collaborator to decline invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.declineInvitation(collaboratorCtx, { invitationId })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      expect(collaborators).toHaveLength(1)
      expect(collaborators[0].status).toBe('declined')

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(0)
    })

    it<CustomTestContext>('should allow owner to revoke pending invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorUser.email!,
        role: 'viewer',
      })

      await listsService.revokeInvitation(ownerCtx, { invitationId })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(0)
    })

    it<CustomTestContext>('should not allow access to list with pending invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const bookmark = await bookmarksService.createBookmark(ownerCtx, {
        type: BookmarkTypes.TEXT,
        text: 'Test bookmark',
      })

      await listsService.addToList(ownerCtx, {
        listId: list.id,
        bookmarkId: bookmark.id,
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await expect(listsService.get(collaboratorCtx, { listId: list.id })).rejects.toThrow('List not found')

      await expect(bookmarksService.getBookmarks(collaboratorCtx, { listId: list.id })).rejects.toThrow(
        'List not found',
      )

      await expect(
        bookmarksService.getBookmark(collaboratorCtx, {
          bookmarkId: bookmark.id,
        }),
      ).rejects.toThrow('Bookmark not found')
    })

    it<CustomTestContext>('should show pending invitations with list details', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test Shared List',
        icon: '📚',
        description: 'A test list for sharing',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'editor',
      })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(1)
      const invitation = pendingInvitations[0]

      expect(invitation.listId).toBe(list.id)
      expect(invitation.role).toBe('editor')
      expect(invitation.list.name).toBe('Test Shared List')
      expect(invitation.list.icon).toBe('📚')
      expect(invitation.list.description).toBe('A test list for sharing')
      expect(invitation.list.owner).toBeDefined()
    })

    it<CustomTestContext>('should show pending invitations in getCollaborators for owner', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      expect(collaborators).toHaveLength(1)
      expect(collaborators[0].status).toBe('pending')
      expect(collaborators[0].role).toBe('viewer')
      expect(collaborators[0].user.email).toBe(collaboratorEmail)
    })

    it<CustomTestContext>('should update hasCollaborators after invitation is accepted', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      expect(list.hasCollaborators).toBe(false)

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const listAfterInvite = await listsService.get(ownerCtx, {
        listId: list.id,
      })
      expect(listAfterInvite.hasCollaborators).toBe(false)

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      const listAfterAccept = await listsService.get(ownerCtx, {
        listId: list.id,
      })
      expect(listAfterAccept.hasCollaborators).toBe(true)
    })

    it<CustomTestContext>('should update hasCollaborators after invitation is declined', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const listAfterInvite = await listsService.get(ownerCtx, {
        listId: list.id,
      })
      expect(listAfterInvite.hasCollaborators).toBe(false)

      await listsService.declineInvitation(collaboratorCtx, { invitationId })

      const listAfterDecline = await listsService.get(ownerCtx, {
        listId: list.id,
      })
      expect(listAfterDecline.hasCollaborators).toBe(false)
    })

    it<CustomTestContext>('should not show declined invitations in pending list', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.declineInvitation(collaboratorCtx, { invitationId })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(0)
    })

    it<CustomTestContext>('should allow re-inviting after decline', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.declineInvitation(collaboratorCtx, { invitationId })

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'editor',
      })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(1)
      expect(pendingInvitations[0].role).toBe('editor')
    })

    it<CustomTestContext>('should not allow accepting non-existent invitation', async ({ ctxFor }) => {
      const collaboratorCtx = ctxFor(1)

      await expect(
        listsService.acceptInvitation(collaboratorCtx, {
          invitationId: 'non-existent-invitation-id',
        }),
      ).rejects.toThrow('Invitation not found')
    })

    it<CustomTestContext>('should not allow accepting already accepted invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      await expect(listsService.acceptInvitation(collaboratorCtx, { invitationId })).rejects.toThrow(
        'Invitation not found',
      )
    })

    it<CustomTestContext>('should show list in shared lists only after accepting invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const listsBefore = await listsService.list(collaboratorCtx)
      expect(listsBefore.lists.find(l => l.id === list.id)).toBeUndefined()

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      const listsAfter = await listsService.list(collaboratorCtx)
      const sharedList = listsAfter.lists.find(l => l.id === list.id)
      expect(sharedList).toBeDefined()
      expect(sharedList?.userRole).toBe('viewer')
    })

    it<CustomTestContext>('should handle multiple pending invitations for different lists', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list1 = await listsService.create(ownerCtx, {
        name: 'List 1',
        icon: '📚',
        type: 'manual',
      })

      const list2 = await listsService.create(ownerCtx, {
        name: 'List 2',
        icon: '📖',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId: invitationId1 } = await listsService.addCollaborator(ownerCtx, {
        listId: list1.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const { invitationId: invitationId2 } = await listsService.addCollaborator(ownerCtx, {
        listId: list2.id,
        email: collaboratorEmail,
        role: 'editor',
      })

      const { invitations: pendingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(pendingInvitations).toHaveLength(2)

      await listsService.acceptInvitation(collaboratorCtx, {
        invitationId: invitationId1,
      })

      const { invitations: remainingInvitations } = await listsService.getPendingInvitations(collaboratorCtx)

      expect(remainingInvitations).toHaveLength(1)
      expect(remainingInvitations[0].id).toBe(invitationId2)
      expect(remainingInvitations[0].listId).toBe(list2.id)
    })

    it<CustomTestContext>('should not allow collaborator to revoke invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'editor')

      const thirdUserEmail = (await usersService.whoami(thirdUserCtx)).email!
      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: thirdUserEmail,
        role: 'viewer',
      })

      await expect(listsService.revokeInvitation(collaboratorCtx, { invitationId })).rejects.toThrow(
        'Invitation not found',
      )
    })

    it<CustomTestContext>('should not allow invited user to revoke their own invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await expect(listsService.revokeInvitation(collaboratorCtx, { invitationId })).rejects.toThrow(
        'Only the list owner can perform this action',
      )
    })

    it<CustomTestContext>('should not allow non-owner/non-invitee to access invitation', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await expect(listsService.revokeInvitation(thirdUserCtx, { invitationId })).rejects.toThrow(
        'Invitation not found',
      )

      await expect(listsService.acceptInvitation(thirdUserCtx, { invitationId })).rejects.toThrow(
        'Invitation not found',
      )

      await expect(listsService.declineInvitation(thirdUserCtx, { invitationId })).rejects.toThrow(
        'Invitation not found',
      )
    })

    it<CustomTestContext>('should not show invitations to collaborators in getCollaborators', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      await addAndAcceptCollaborator(ownerCtx, collaboratorCtx, list.id, 'viewer')

      const thirdUserEmail = (await usersService.whoami(thirdUserCtx)).email!
      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: thirdUserEmail,
        role: 'viewer',
      })

      const ownerView = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })
      expect(ownerView.collaborators).toHaveLength(2)

      const collaboratorView = await listsService.getCollaborators(collaboratorCtx, { listId: list.id })
      expect(collaboratorView.collaborators).toHaveLength(1)
      expect(collaboratorView.collaborators[0].status).toBe('accepted')
    })

    it<CustomTestContext>('should allow owner to see both accepted collaborators and pending invitations', async ({
      ctxFor,
    }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)
      const thirdUserCtx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorEmail = (await usersService.whoami(collaboratorCtx)).email!
      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'editor',
      })

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      const thirdUserEmail = (await usersService.whoami(thirdUserCtx)).email!
      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: thirdUserEmail,
        role: 'viewer',
      })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      expect(collaborators).toHaveLength(2)

      const acceptedCollaborator = collaborators.find(c => c.status === 'accepted')
      const pendingCollaborator = collaborators.find(c => c.status === 'pending')

      expect(acceptedCollaborator).toBeDefined()
      expect(acceptedCollaborator?.role).toBe('editor')
      expect(acceptedCollaborator?.user.email).toBe(collaboratorEmail)

      expect(pendingCollaborator).toBeDefined()
      expect(pendingCollaborator?.role).toBe('viewer')
      expect(pendingCollaborator?.user.email).toBe(thirdUserEmail)
    })

    it<CustomTestContext>('should not show invitee name for pending invitations', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const collaboratorEmail = collaboratorUser.email!
      const collaboratorName = collaboratorUser.name

      await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      const pendingInvitation = collaborators.find(c => c.status === 'pending')

      expect(pendingInvitation).toBeDefined()
      expect(pendingInvitation?.user.name).toBe('Pending User')
      expect(pendingInvitation?.user.name).not.toBe(collaboratorName)
      expect(pendingInvitation?.user.email).toBe(collaboratorEmail)
    })

    it<CustomTestContext>('should show invitee name after invitation is accepted', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const collaboratorEmail = collaboratorUser.email!
      const collaboratorName = collaboratorUser.name

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      const beforeAccept = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })
      const pendingInvitation = beforeAccept.collaborators.find(c => c.status === 'pending')
      expect(pendingInvitation?.user.name).toBe('Pending User')

      await listsService.acceptInvitation(collaboratorCtx, { invitationId })

      const afterAccept = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })
      const acceptedCollaborator = afterAccept.collaborators.find(c => c.status === 'accepted')
      expect(acceptedCollaborator?.user.name).toBe(collaboratorName)
      expect(acceptedCollaborator?.user.email).toBe(collaboratorEmail)
    })

    it<CustomTestContext>('should not show invitee name for declined invitations', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaboratorCtx = ctxFor(1)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const collaboratorUser = await usersService.whoami(collaboratorCtx)
      const collaboratorEmail = collaboratorUser.email!
      const collaboratorName = collaboratorUser.name

      const { invitationId } = await listsService.addCollaborator(ownerCtx, {
        listId: list.id,
        email: collaboratorEmail,
        role: 'viewer',
      })

      await listsService.declineInvitation(collaboratorCtx, { invitationId })

      const { collaborators } = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      const declinedInvitation = collaborators.find(c => c.status === 'declined')

      expect(declinedInvitation).toBeDefined()
      expect(declinedInvitation?.user.name).toBe('Pending User')
      expect(declinedInvitation?.user.name).not.toBe(collaboratorName)
      expect(declinedInvitation?.user.email).toBe(collaboratorEmail)
    })

    it<CustomTestContext>('should hide emails from non-owners', async ({ ctxFor }) => {
      const ownerCtx = ctxFor(0)
      const collaborator1Ctx = ctxFor(1)
      const collaborator2Ctx = ctxFor(2)

      const list = await listsService.create(ownerCtx, {
        name: 'Test List',
        icon: '📚',
        type: 'manual',
      })

      const ownerUser = await usersService.whoami(ownerCtx)
      const ownerEmail = ownerUser.email!

      const collaborator1User = await usersService.whoami(collaborator1Ctx)
      const collaborator1Email = collaborator1User.email!

      const collaborator2User = await usersService.whoami(collaborator2Ctx)
      const collaborator2Email = collaborator2User.email!

      await addAndAcceptCollaborator(ownerCtx, collaborator1Ctx, list.id, 'editor')
      await addAndAcceptCollaborator(ownerCtx, collaborator2Ctx, list.id, 'viewer')

      const ownerView = await listsService.getCollaborators(ownerCtx, {
        listId: list.id,
      })

      expect(ownerView.owner?.email).toBe(ownerEmail)

      const ownerViewCollaborators = ownerView.collaborators.filter(c => c.status === 'accepted')
      expect(ownerViewCollaborators).toHaveLength(2)

      const ownerViewCollab1 = ownerViewCollaborators.find(c => c.user.email === collaborator1Email)
      const ownerViewCollab2 = ownerViewCollaborators.find(c => c.user.email === collaborator2Email)

      expect(ownerViewCollab1?.user.email).toBe(collaborator1Email)
      expect(ownerViewCollab2?.user.email).toBe(collaborator2Email)

      const collaborator1View = await listsService.getCollaborators(collaborator1Ctx, { listId: list.id })

      expect(collaborator1View.owner?.email).toBe(null)

      const collab1ViewCollaborators = collaborator1View.collaborators.filter(c => c.status === 'accepted')
      expect(collab1ViewCollaborators).toHaveLength(2)

      collab1ViewCollaborators.forEach(c => {
        expect(c.user.email).toBe(null)
      })

      const collaborator2View = await listsService.getCollaborators(collaborator2Ctx, { listId: list.id })

      expect(collaborator2View.owner?.email).toBe(null)

      const collab2ViewCollaborators = collaborator2View.collaborators.filter(c => c.status === 'accepted')
      expect(collab2ViewCollaborators).toHaveLength(2)

      collab2ViewCollaborators.forEach(c => {
        expect(c.user.email).toBe(null)
      })
    })
  })
})
