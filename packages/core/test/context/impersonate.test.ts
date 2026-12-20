import type { CustomTestContext } from '../test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildImpersonatingAuthedContext } from '../../src/context/index'
import { bookmarksService, usersService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach())

describe('buildImpersonatingAuthedContext', () => {
  it<CustomTestContext>('returns an AuthedContext for the target user', async ({ db, env, users }) => {
    const ctx = await buildImpersonatingAuthedContext(users[0].id, db, env)
    expect(ctx.user.id).toBe(users[0].id)
    expect(ctx.user.email).toBe(users[0].email)
    expect(ctx.auth).toEqual({ type: 'internal' })

    const whoami = await usersService.whoami(ctx)
    expect(whoami.id).toBe(users[0].id)
  })

  it<CustomTestContext>('throws NOT_FOUND if the user does not exist', async ({ db, env }) => {
    await expect(buildImpersonatingAuthedContext('non-existent-user-id', db, env)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    })
  })

  it<CustomTestContext>('scopes service calls to the impersonated user', async ({ db, env, users }) => {
    const ctx1 = await buildImpersonatingAuthedContext(users[0].id, db, env)
    const ctx2 = await buildImpersonatingAuthedContext(users[1].id, db, env)

    const created = await bookmarksService.createBookmark(ctx1, {
      type: 'text',
      text: 'impersonated note',
    })

    const user1Bookmarks = await bookmarksService.getBookmarks(ctx1, {})
    expect(user1Bookmarks.bookmarks.map(b => b.id)).toContain(created.id)

    const user2Bookmarks = await bookmarksService.getBookmarks(ctx2, {})
    expect(user2Bookmarks.bookmarks).toHaveLength(0)
  })
})
