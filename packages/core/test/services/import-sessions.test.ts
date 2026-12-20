import type { AuthedContext } from '../../src/context/index'
import type { CustomTestContext } from '../test-utils'
import type {
  zCreateImportSessionRequestSchema,
  zDeleteImportSessionRequestSchema,
  zGetImportSessionStatsRequestSchema,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import type { zNewBookmarkListSchema } from '@liteuni/litekeep-shared/schemas/lists'
import type { z } from 'zod'
import {
  bookmarkLinks,
  bookmarks,
  bookmarkTexts,
  importSessionBookmarks,
  importSessions,
  importStagingBookmarks,
} from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { ImportSessionsService, importSessionsService, listsService, usersService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('importSessions Service', () => {
  async function createTestList(ctx: AuthedContext) {
    const newListInput: z.infer<typeof zNewBookmarkListSchema> = {
      name: 'Test Import List',
      description: 'A test list for imports',
      icon: '📋',
      type: 'manual',
    }
    const createdList = await listsService.create(ctx, newListInput)
    return createdList.id
  }

  it<CustomTestContext>('create import session', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const listId = await createTestList(ctx)

    const newSessionInput: z.infer<typeof zCreateImportSessionRequestSchema> = {
      name: 'Test Import Session',
      rootListId: listId,
    }

    const createdSession = await importSessionsService.createImportSession(ctx, newSessionInput)

    expect(typeof createdSession.id).toBe('string')
    expect(createdSession.id.length).toBeGreaterThan(0)

    const sessions = await importSessionsService.listImportSessions(ctx)
    const sessionFromList = sessions.sessions.find(s => s.id === createdSession.id)
    expect(sessionFromList).toBeDefined()
    expect(sessionFromList?.name).toEqual(newSessionInput.name)
    expect(sessionFromList?.rootListId).toEqual(listId)
  })

  it<CustomTestContext>('create import session without rootListId', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const newSessionInput: z.infer<typeof zCreateImportSessionRequestSchema> = {
      name: 'Test Import Session',
    }

    const createdSession = await importSessionsService.createImportSession(ctx, newSessionInput)

    expect(typeof createdSession.id).toBe('string')
    expect(createdSession.id.length).toBeGreaterThan(0)

    const sessions = await importSessionsService.listImportSessions(ctx)
    const sessionFromList = sessions.sessions.find(s => s.id === createdSession.id)
    expect(sessionFromList?.rootListId).toBeNull()
  })

  it<CustomTestContext>('get import session stats', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const session = await importSessionsService.createImportSession(ctx, {
      name: 'Test Import Session',
    })

    await importSessionsService.stageImportedBookmarks(ctx, {
      importSessionId: session.id,
      bookmarks: [
        { type: 'text', content: 'Test bookmark 1', tags: [], listIds: [] },
        { type: 'text', content: 'Test bookmark 2', tags: [], listIds: [] },
      ],
    })

    const statsInput: z.infer<typeof zGetImportSessionStatsRequestSchema> = {
      importSessionId: session.id,
    }

    const stats = await importSessionsService.getImportSessionStats(ctx, statsInput)

    expect(stats).toMatchObject({
      id: session.id,
      name: 'Test Import Session',
      status: 'staging',
      totalBookmarks: 2,
      pendingBookmarks: 2,
      completedBookmarks: 0,
      failedBookmarks: 0,
      processingBookmarks: 0,
    })
  })

  it<CustomTestContext>('archives completed sessions while retaining stats', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const session = await importSessionsService.createImportSession(ctx, {
      name: 'Completed Import Session',
    })
    const user = (await db.query.users.findFirst())!
    const [legacyBookmark] = await db
      .insert(bookmarks)
      .values({ userId: user.id, type: BookmarkTypes.TEXT })
      .returning()
    await db.insert(importSessionBookmarks).values({
      importSessionId: session.id,
      bookmarkId: legacyBookmark.id,
    })

    await db.insert(importStagingBookmarks).values([
      {
        importSessionId: session.id,
        type: 'text',
        content: 'Imported bookmark 1',
        status: 'completed',
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'Imported bookmark 2',
        status: 'completed',
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'Rejected bookmark',
        status: 'failed',
      },
    ])
    await db
      .update(importSessions)
      .set({
        status: 'completed',
        completedAt: new Date('2026-01-01T00:00:00.000Z'),
      })
      .where(eq(importSessions.id, session.id))

    const recentSession = await importSessionsService.createImportSession(ctx, {
      name: 'Recent Completed Import Session',
    })
    await db.insert(importStagingBookmarks).values({
      importSessionId: recentSession.id,
      type: 'text',
      content: 'Recent imported bookmark',
      status: 'completed',
    })
    await db
      .update(importSessions)
      .set({
        status: 'completed',
        completedAt: new Date('2026-01-02T00:00:00.000Z'),
      })
      .where(eq(importSessions.id, recentSession.id))

    const archivedCount = await new ImportSessionsService(db).archiveCompletedSystem(
      new Date('2026-01-01T00:00:00.000Z'),
    )

    expect(archivedCount).toBe(1)
    await expect(
      db.query.importStagingBookmarks.findMany({
        where: eq(importStagingBookmarks.importSessionId, session.id),
      }),
    ).resolves.toHaveLength(0)
    await expect(
      db.query.importSessionBookmarks.findMany({
        where: eq(importSessionBookmarks.importSessionId, session.id),
      }),
    ).resolves.toHaveLength(0)

    await expect(
      importSessionsService.getImportSessionStats(ctx, {
        importSessionId: session.id,
      }),
    ).resolves.toMatchObject({
      status: 'archived',
      totalBookmarks: 3,
      completedBookmarks: 2,
      failedBookmarks: 1,
      pendingBookmarks: 0,
      processingBookmarks: 0,
    })
    await expect(
      importSessionsService.getImportSessionResults(ctx, {
        importSessionId: session.id,
      }),
    ).resolves.toMatchObject({ items: [], nextCursor: null })
    await expect(
      importSessionsService.getImportSessionStats(ctx, {
        importSessionId: recentSession.id,
      }),
    ).resolves.toMatchObject({ status: 'completed', totalBookmarks: 1 })
  })

  it<CustomTestContext>('stats reflect crawl and tagging status for completed staging bookmarks', async ({
    ctxFor,
    db,
  }) => {
    const ctx = ctxFor(0)

    const session = await importSessionsService.createImportSession(ctx, {
      name: 'Test Import Session',
    })

    const user = (await db.query.users.findFirst())!

    const [completedLinkBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.LINK,
        taggingStatus: 'success',
      })
      .returning()
    await db.insert(bookmarkLinks).values({
      id: completedLinkBookmark.id,
      url: 'https://example.com/1',
      crawlStatus: 'success',
    })

    const [crawlPendingBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.LINK,
        taggingStatus: 'success',
      })
      .returning()
    await db.insert(bookmarkLinks).values({
      id: crawlPendingBookmark.id,
      url: 'https://example.com/2',
      crawlStatus: 'pending',
    })

    const [tagPendingBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.TEXT,
        taggingStatus: 'pending',
      })
      .returning()
    await db.insert(bookmarkTexts).values({
      id: tagPendingBookmark.id,
      text: 'Test text',
    })

    const [crawlFailedBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.LINK,
        taggingStatus: 'success',
      })
      .returning()
    await db.insert(bookmarkLinks).values({
      id: crawlFailedBookmark.id,
      url: 'https://example.com/3',
      crawlStatus: 'failure',
    })

    const [tagFailedBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.TEXT,
        taggingStatus: 'failure',
      })
      .returning()
    await db.insert(bookmarkTexts).values({
      id: tagFailedBookmark.id,
      text: 'Test text 2',
    })

    const [completedTextBookmark] = await db
      .insert(bookmarks)
      .values({
        userId: user.id,
        type: BookmarkTypes.TEXT,
        taggingStatus: 'success',
      })
      .returning()
    await db.insert(bookmarkTexts).values({
      id: completedTextBookmark.id,
      text: 'Test text 3',
    })

    await db.insert(importStagingBookmarks).values([
      {
        importSessionId: session.id,
        type: 'text',
        content: 'pending staging',
        status: 'pending',
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'processing staging',
        status: 'processing',
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'failed staging',
        status: 'failed',
      },
      {
        importSessionId: session.id,
        type: 'link',
        url: 'https://example.com/1',
        status: 'completed',
        resultBookmarkId: completedLinkBookmark.id,
      },
      {
        importSessionId: session.id,
        type: 'link',
        url: 'https://example.com/2',
        status: 'processing',
        resultBookmarkId: crawlPendingBookmark.id,
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'tag pending',
        status: 'processing',
        resultBookmarkId: tagPendingBookmark.id,
      },
      {
        importSessionId: session.id,
        type: 'link',
        url: 'https://example.com/3',
        status: 'completed',
        resultBookmarkId: crawlFailedBookmark.id,
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'tag failed',
        status: 'completed',
        resultBookmarkId: tagFailedBookmark.id,
      },
      {
        importSessionId: session.id,
        type: 'text',
        content: 'completed text',
        status: 'completed',
        resultBookmarkId: completedTextBookmark.id,
      },
    ])

    const stats = await importSessionsService.getImportSessionStats(ctx, {
      importSessionId: session.id,
    })

    expect(stats).toMatchObject({
      totalBookmarks: 9,
      pendingBookmarks: 1,
      processingBookmarks: 3,
      completedBookmarks: 4,
      failedBookmarks: 1,
    })
  })

  it<CustomTestContext>('list import sessions returns all sessions', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const sessionNames = ['Session 1', 'Session 2', 'Session 3']
    for (const name of sessionNames) {
      await importSessionsService.createImportSession(ctx, { name })
    }

    const result = await importSessionsService.listImportSessions(ctx)

    expect(result.sessions).toHaveLength(3)
    expect(result.sessions.map(session => session.name)).toEqual(sessionNames)
    expect(result.sessions.every(session => session.totalBookmarks === 0)).toBe(true)
  })

  it<CustomTestContext>('delete import session', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const session = await importSessionsService.createImportSession(ctx, {
      name: 'Session to Delete',
    })

    const deleteInput: z.infer<typeof zDeleteImportSessionRequestSchema> = {
      importSessionId: session.id,
    }

    const result = await importSessionsService.deleteImportSession(ctx, deleteInput)
    expect(result.success).toBe(true)

    await expect(
      importSessionsService.getImportSessionStats(ctx, {
        importSessionId: session.id,
      }),
    ).rejects.toThrow('Import session not found')
  })

  it<CustomTestContext>("cannot create session with another user's root list", async ({ ctxFor }) => {
    const otherUsersListId = await createTestList(ctxFor(1))

    await expect(
      importSessionsService.createImportSession(ctxFor(0), {
        name: 'Sneaky Session',
        rootListId: otherUsersListId,
      }),
    ).rejects.toThrow('List not found')
  })

  it<CustomTestContext>('cannot create session with a nonexistent root list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    await expect(
      importSessionsService.createImportSession(ctx, {
        name: 'Missing List Session',
        rootListId: 'nonexistent-list-id',
      }),
    ).rejects.toThrow('List not found')

    await expect(
      importSessionsService.createImportSession(ctx, {
        name: 'Empty List Id Session',
        rootListId: '',
      }),
    ).rejects.toThrow('List not found')
  })

  it<CustomTestContext>('cannot create session with a smart root list', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const smartList = await listsService.create(ctx, {
      name: 'Smart List',
      icon: '🧠',
      type: 'smart',
      query: '#tag',
    })

    await expect(
      importSessionsService.createImportSession(ctx, {
        name: 'Smart List Session',
        rootListId: smartList.id,
      }),
    ).rejects.toThrow('Smart lists cannot be used as an import root list')
  })

  it<CustomTestContext>('root list collaborators need edit access', async ({ ctxFor }) => {
    const ownerCtx = ctxFor(0)
    const collaboratorCtx = ctxFor(1)
    const listId = await createTestList(ownerCtx)

    const collaboratorUser = await usersService.whoami(collaboratorCtx)
    const { invitationId } = await listsService.addCollaborator(ownerCtx, {
      listId,
      email: collaboratorUser.email!,
      role: 'viewer',
    })
    await listsService.acceptInvitation(collaboratorCtx, { invitationId })

    await expect(
      importSessionsService.createImportSession(collaboratorCtx, {
        name: 'Viewer Session',
        rootListId: listId,
      }),
    ).rejects.toThrow('User is not allowed to edit this list')

    await listsService.updateCollaboratorRole(ownerCtx, {
      listId,
      userId: collaboratorUser.id,
      role: 'editor',
    })

    const session = await importSessionsService.createImportSession(collaboratorCtx, {
      name: 'Editor Session',
      rootListId: listId,
    })
    expect(session.id).toEqual(expect.any(String))
  })

  it<CustomTestContext>("cannot access other user's session", async ({ ctxFor }) => {
    const ctx1 = ctxFor(0)
    const ctx2 = ctxFor(1)

    const session = await importSessionsService.createImportSession(ctx1, {
      name: 'User 1 Session',
    })

    await expect(
      importSessionsService.getImportSessionStats(ctx2, {
        importSessionId: session.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    await expect(
      importSessionsService.deleteImportSession(ctx2, {
        importSessionId: session.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it<CustomTestContext>("cannot stage other user's session", async ({ ctxFor }) => {
    const ctx1 = ctxFor(0)
    const ctx2 = ctxFor(1)

    const session = await importSessionsService.createImportSession(ctx1, {
      name: 'User 1 Session',
    })

    await expect(
      importSessionsService.stageImportedBookmarks(ctx2, {
        importSessionId: session.id,
        bookmarks: [
          {
            type: 'text',
            content: 'Test bookmark',
            tags: [],
            listIds: [],
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
