import { assert, beforeEach, describe, expect, inject, it } from 'vitest'
import { createTestUser, ensureOk, getApiClient, requireData } from '../../utils/api'
import { waitUntil } from '../../utils/general'

// "local" fetches feeds directly; "remote" delegates to the sandbox service
describe.each([
  { mode: 'local', port: inject('litekeepPort') },
  { mode: 'remote', port: inject('litekeepRemotePort') },
])('feed Worker Tests ($mode)', ({ port }) => {
  if (!port) {
    throw new Error('Missing required environment variables')
  }

  let apiKey: string

  beforeEach(async () => {
    apiKey = await createTestUser(undefined, String(port))
  })

  it('should fetch and parse an RSS feed and create bookmarks', async () => {
    const client = getApiClient(apiKey, String(port))

    const feed = requireData(
      await client.POST('/feeds', {
        body: {
          name: 'Test Feed',
          url: 'http://nginx:80/feed.xml',
          enabled: true,
        },
      }),
    )

    expect(feed.id).toBeDefined()
    expect(feed.lastFetchedStatus).toBe('pending')
    expect(feed.lastSuccessfulFetchAt).toBeNull()

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )

    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      return updated.lastFetchedStatus === 'success'
    }, 'Feed is fetched successfully')

    const fetchedFeed = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
    expect(fetchedFeed.lastFetchedStatus).toBe('success')
    expect(fetchedFeed.lastFetchedAt).toBeDefined()
    expect(fetchedFeed.lastSuccessfulFetchAt).toBeDefined()

    const bookmarks = requireData(
      await client.GET('/bookmarks', {
        params: { query: { archived: false } },
      }),
    )

    expect(bookmarks.bookmarks.length).toBe(2)

    const titles = bookmarks.bookmarks.map(b => b.title)
    expect(titles).toContain('First Test Article')
    expect(titles).toContain('Second Test Article')

    const urls = bookmarks.bookmarks.map(b => {
      assert(b.content.type === 'link')
      return b.content.url
    })
    expect(urls).toContain('http://nginx:80/hello.html')
    expect(urls).toContain('http://nginx:80/hello.html?article=2')
  })

  it('should import tags from RSS categories when importTags is enabled', async () => {
    const client = getApiClient(apiKey, String(port))

    const feed = requireData(
      await client.POST('/feeds', {
        body: {
          name: 'Test Feed With Tags',
          url: 'http://nginx:80/feed.xml',
          enabled: true,
          importTags: true,
        },
      }),
    )

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )

    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      return updated.lastFetchedStatus === 'success'
    }, 'Feed with tags is fetched successfully')

    const bookmarks = requireData(
      await client.GET('/bookmarks', {
        params: { query: { archived: false } },
      }),
    )
    expect(bookmarks.bookmarks.length).toBe(2)

    const firstArticle = bookmarks.bookmarks.find(b => b.title === 'First Test Article')
    assert(firstArticle)
    const firstTags = firstArticle.tags.map(t => t.name)
    expect(firstTags).toContain('tech')
    expect(firstTags).toContain('testing')

    const secondArticle = bookmarks.bookmarks.find(b => b.title === 'Second Test Article')
    assert(secondArticle)
    const secondTags = secondArticle.tags.map(t => t.name)
    expect(secondTags).toContain('news')
  })

  it('should not create duplicate bookmarks on re-fetch', async () => {
    const client = getApiClient(apiKey, String(port))

    const feed = requireData(
      await client.POST('/feeds', {
        body: {
          name: 'Test Feed Dedup',
          url: 'http://nginx:80/feed.xml',
          enabled: true,
        },
      }),
    )

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )
    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      return updated.lastFetchedStatus === 'success'
    }, 'First feed fetch completes')

    const afterFirstFetch = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
    assert(afterFirstFetch.lastSuccessfulFetchAt !== null)
    const firstSuccessfulFetchAt = afterFirstFetch.lastSuccessfulFetchAt

    const firstFetch = requireData(await client.GET('/bookmarks', { params: { query: { archived: false } } }))
    expect(firstFetch.bookmarks.length).toBe(2)

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )
    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      assert(updated.lastSuccessfulFetchAt !== null)
      return new Date(updated.lastSuccessfulFetchAt) > new Date(firstSuccessfulFetchAt)
    }, 'Second feed fetch completes')

    const secondFetch = requireData(await client.GET('/bookmarks', { params: { query: { archived: false } } }))
    expect(secondFetch.bookmarks.length).toBe(2)
  })

  it('should preserve the last successful fetch after a failed fetch', async () => {
    const client = getApiClient(apiKey, String(port))

    const feed = requireData(
      await client.POST('/feeds', {
        body: {
          name: 'Test Feed Failure Tracking',
          url: 'http://nginx:80/feed.xml',
          enabled: true,
        },
      }),
    )

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )
    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      return updated.lastFetchedStatus === 'success'
    }, 'Initial successful feed fetch completes')

    const afterSuccess = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
    assert(afterSuccess.lastSuccessfulFetchAt !== null)
    const firstSuccessfulFetchAt = afterSuccess.lastSuccessfulFetchAt

    requireData(
      await client.PATCH('/feeds/{feedId}', {
        params: { path: { feedId: feed.id } },
        body: { url: 'http://nginx:80/hello.html' },
      }),
    )

    ensureOk(
      await client.POST('/feeds/{feedId}/fetch', {
        params: { path: { feedId: feed.id } },
      }),
    )
    await waitUntil(async () => {
      const updated = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
      return updated.lastFetchedStatus === 'failure'
    }, 'Failed feed fetch completes')

    const afterFailure = requireData(await client.GET('/feeds/{feedId}', { params: { path: { feedId: feed.id } } }))
    assert(afterFailure.lastFetchedAt !== null)
    assert(afterFailure.lastSuccessfulFetchAt !== null)

    expect(afterFailure.lastFetchedStatus).toBe('failure')
    expect(afterFailure.lastSuccessfulFetchAt).toBe(firstSuccessfulFetchAt)
    expect(new Date(afterFailure.lastFetchedAt) > new Date(afterFailure.lastSuccessfulFetchAt)).toBe(true)
  })
})
