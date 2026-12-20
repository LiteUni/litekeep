import type { CustomTestContext } from '../test-utils'
import { beforeEach, describe, expect, it } from 'vitest'
import { FeedsService, feedsService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('feeds Service', () => {
  it<CustomTestContext>('create feed', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const newFeed = await feedsService.create(ctx, {
      name: 'Test Feed',
      url: 'https://example.com/feed.xml',
      enabled: true,
    })

    expect(newFeed).toBeDefined()
    expect(newFeed.name).toEqual('Test Feed')
    expect(newFeed.url).toEqual('https://example.com/feed.xml')
    expect(newFeed.enabled).toBe(true)
  })

  it<CustomTestContext>('update feed', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdFeed = await feedsService.create(ctx, {
      name: 'Test Feed',
      url: 'https://example.com/feed.xml',
      enabled: true,
    })

    const updatedFeed = await feedsService.update(ctx, {
      feedId: createdFeed.id,
      name: 'Updated Feed',
      url: 'https://updated-example.com/feed.xml',
      enabled: false,
    })

    expect(updatedFeed.name).toEqual('Updated Feed')
    expect(updatedFeed.url).toEqual('https://updated-example.com/feed.xml')
    expect(updatedFeed.enabled).toBe(false)

    await expect(async () =>
      feedsService.update(ctx, {
        feedId: 'non-existent-id',
        name: 'Fail',
        url: 'https://fail.com',
        enabled: true,
      }),
    ).rejects.toThrow(/Feed not found/)
  })

  it<CustomTestContext>('list feeds', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await feedsService.create(ctx, {
      name: 'Feed 1',
      url: 'https://example1.com/feed.xml',
      enabled: true,
    })
    await feedsService.create(ctx, {
      name: 'Feed 2',
      url: 'https://example2.com/feed.xml',
      enabled: true,
    })

    const result = await feedsService.list(ctx)
    expect(result.feeds).toBeDefined()
    expect(result.feeds.length).toBeGreaterThanOrEqual(2)
    expect(result.feeds.some(f => f.name === 'Feed 1')).toBe(true)
    expect(result.feeds.some(f => f.name === 'Feed 2')).toBe(true)
  })

  it<CustomTestContext>('delete feed', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdFeed = await feedsService.create(ctx, {
      name: 'Test Feed',
      url: 'https://example.com/feed.xml',
      enabled: true,
    })

    await feedsService.delete(ctx, { feedId: createdFeed.id })

    await expect(async () =>
      feedsService.update(ctx, {
        feedId: createdFeed.id,
        name: 'Updated',
        url: 'https://updated.com',
        enabled: true,
      }),
    ).rejects.toThrow(/Feed not found/)
  })

  it<CustomTestContext>('delete feed returns not found when the row is gone', async ({ ctxFor, db }) => {
    const ctx = ctxFor(0)
    const createdFeed = await feedsService.create(ctx, {
      name: 'Test Feed',
      url: 'https://example.com/feed.xml',
      enabled: true,
    })

    await feedsService.delete(ctx, { feedId: createdFeed.id })

    await expect(async () =>
      new FeedsService(db).delete({
        id: createdFeed.id,
        userId: ctx.user.id,
      } as never),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it<CustomTestContext>('privacy for feeds', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const user1Feed = await feedsService.create(ctx0, {
      name: 'User 1 Feed',
      url: 'https://user1-feed.com/feed.xml',
      enabled: true,
    })
    const user2Feed = await feedsService.create(ctx1, {
      name: 'User 2 Feed',
      url: 'https://user2-feed.com/feed.xml',
      enabled: true,
    })

    await expect(async () => feedsService.delete(ctx0, { feedId: user2Feed.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )
    await expect(async () =>
      feedsService.update(ctx0, {
        feedId: user2Feed.id,
        name: 'Fail',
        url: 'https://fail.com',
        enabled: true,
      }),
    ).rejects.toThrow(/User is not allowed to access resource/)

    const user1List = await feedsService.list(ctx0)
    expect(user1List.feeds.some(f => f.id === user1Feed.id)).toBe(true)
    expect(user1List.feeds.some(f => f.id === user2Feed.id)).toBe(false)
  })

  it<CustomTestContext>('feed limit enforcement', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    for (let i = 0; i < 1000; i++) {
      await feedsService.create(ctx, {
        name: `Feed ${i}`,
        url: `https://example${i}.com/feed.xml`,
        enabled: true,
      })
    }

    await expect(async () =>
      feedsService.create(ctx, {
        name: 'Feed 1001',
        url: 'https://example1001.com/feed.xml',
        enabled: true,
      }),
    ).rejects.toThrow(/maximum number of feeds \(1000\)/)
  })
})
