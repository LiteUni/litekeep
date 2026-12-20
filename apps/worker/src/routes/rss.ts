import { createRoute, z } from '@hono/zod-openapi'
import { List } from '@liteuni/litekeep-core'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { MAX_NUM_BOOKMARKS_PER_PAGE } from '@liteuni/litekeep-shared/constants'
import { createOpenApiSubApp } from '../openapi/hono'
import { pathParams } from '../openapi/schemas'
import { respondWithHttpCache, stripTokenQueryParam } from '../utils/http-cache'
import { toRss } from '../utils/rss'

const getListRssFeedRoute = createRoute({
  operationId: 'getListRssFeed',
  method: 'get',
  path: '/lists/{listId}',
  description: 'Retrieve an RSS 2.0 XML feed for a list using an RSS token.',
  summary: 'Get list RSS feed',
  tags: ['RSS'],
  request: {
    params: z.object({ listId: pathParams.listId }),
    query: z.object({
      token: z.string().min(1).optional().describe('List RSS access token.'),
      limit: z.coerce.number().int().min(1).max(MAX_NUM_BOOKMARKS_PER_PAGE).optional(),
    }),
  },
  responses: {
    200: {
      description: 'RSS 2.0 XML feed.',
      content: {
        'application/rss+xml': {
          schema: z.string(),
        },
      },
    },
    401: { description: 'Missing or invalid RSS token.' },
    404: { description: 'List not found.' },
  },
})

export const rssRoute = createOpenApiSubApp().openapi(getListRssFeedRoute, async c => {
  const { listId } = c.req.valid('param')
  const searchParams = c.req.valid('query')
  const res = await List.getPublicListContents(c.var.ctx, listId, searchParams.token ?? null, {
    limit: searchParams.limit ?? 20,
    order: 'desc',
    cursor: null,
  })

  const config = getServerConfig(c.env)
  const rssFeed = toRss(
    {
      title: `Bookmarks from ${res.list.icon} ${res.list.name}`,
      feedUrl: `${config.publicApiUrl}/v1/rss/lists/${listId}`,
      siteUrl: `${config.publicUrl}/dashboard/lists/${listId}`,
      description: res.list.description ?? undefined,
      publicUrl: config.publicUrl,
    },
    res.bookmarks,
  )

  return respondWithHttpCache(c, rssFeed, {
    contentType: 'application/rss+xml',
    cacheControl: 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
    edgeCacheKey: stripTokenQueryParam(c.req.url),
  })
})
