import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { beforeEach, describe, expect, inject, it } from 'vitest'
import { createTestUser, ensureOk, getApiClient, requireData } from '../../utils/api'

describe('rSS Feed API', () => {
  const port = inject('litekeepPort')

  if (!port) {
    throw new Error('Missing required environment variables')
  }

  async function fetchRssFeed(listId: string, token: string) {
    return fetch(`http://localhost:${port}/api/v1/rss/lists/${listId}?token=${token}`)
  }

  async function seedDatabase(currentApiKey: string) {
    const client = getApiClient(currentApiKey, String(port))

    const manualList = requireData(
      await client.POST('/lists', {
        body: {
          name: 'Test List #1',
          icon: '🚀',
          type: 'manual',
        },
      }),
    )

    const smartList = requireData(
      await client.POST('/lists', {
        body: {
          name: 'Test List #2',
          icon: '🚀',
          type: 'smart',
          query: 'is:fav',
        },
      }),
    )

    const createBookmark1 = requireData(
      await client.POST('/bookmarks', {
        body: {
          title: 'Test Bookmark #1',
          url: 'https://example.com',
          type: BookmarkTypes.LINK,
        },
      }),
    )

    const createBookmark2 = requireData(
      await client.POST('/bookmarks', {
        body: {
          title: 'Test Bookmark #2',
          url: 'https://example.com/2',
          type: BookmarkTypes.LINK,
          favourited: true,
        },
      }),
    )

    ensureOk(
      await client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId: manualList.id, bookmarkId: createBookmark1.id } },
      }),
    )

    return { manualList, smartList, createBookmark1, createBookmark2 }
  }

  let apiKey: string

  beforeEach(async () => {
    apiKey = await createTestUser()
  })

  it('should generate rss feed for manual lists', async () => {
    const { manualList } = await seedDatabase(apiKey)
    const client = getApiClient(apiKey, String(port))

    const token = requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: manualList.id } },
      }),
    )

    const res = await fetchRssFeed(manualList.id, token.token)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/rss+xml')

    const text = await res.text()
    expect(text).toContain('Test Bookmark #1')
    expect(text).not.toContain('Test Bookmark #2')
  })

  it('should generate rss feed for smart lists', async () => {
    const { smartList } = await seedDatabase(apiKey)
    const client = getApiClient(apiKey, String(port))

    const token = requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    const res = await fetchRssFeed(smartList.id, token.token)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/rss+xml')

    const text = await res.text()
    expect(text).not.toContain('Test Bookmark #1')
    expect(text).toContain('Test Bookmark #2')
  })

  it('should fail when the token is invalid', async () => {
    const { smartList } = await seedDatabase(apiKey)
    const client = getApiClient(apiKey, String(port))

    const token = requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    let res = await fetchRssFeed(smartList.id, token.token)
    expect(res.status).toBe(200)

    requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    res = await fetchRssFeed(smartList.id, token.token)
    expect(res.status).toBe(404)
  })

  it('should fail when rss gets disabled', async () => {
    const { smartList } = await seedDatabase(apiKey)
    const client = getApiClient(apiKey, String(port))

    const token = requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    const res = await fetchRssFeed(smartList.id, token.token)
    expect(res.status).toBe(200)

    ensureOk(
      await client.DELETE('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    const res2 = await fetchRssFeed(smartList.id, token.token)
    expect(res2.status).toBe(404)
  })

  it('should fail when no token is provided', async () => {
    const { smartList } = await seedDatabase(apiKey)
    const client = getApiClient(apiKey, String(port))

    requireData(
      await client.POST('/lists/{listId}/rss-token', {
        params: { path: { listId: smartList.id } },
      }),
    )

    const res2 = await fetchRssFeed(smartList.id, '')
    expect(res2.status).toBe(400)
  })
})
