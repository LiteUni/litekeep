import { createRoute, z } from '@hono/zod-openapi'
import { feedsService } from '@liteuni/litekeep-core'
import { zNewFeedSchema, zUpdateFeedSchema } from '@liteuni/litekeep-shared/schemas/feeds'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, feedSchema, pathParams, unauthorizedResponse } from '../openapi/schemas'

const zCreateFeedBody = zNewFeedSchema.extend({
  enabled: z.boolean().optional().default(true),
})

const listFeedsRoute = createRoute({
  operationId: 'listFeeds',
  method: 'get',
  path: '/',
  description: 'Retrieve all RSS feed subscriptions for the authenticated user.',
  summary: 'Get all feeds',
  tags: ['Feeds'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'A list of all feeds.',
      content: {
        'application/json': {
          schema: z.object({
            feeds: z.array(feedSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createFeedRoute = createRoute({
  operationId: 'createFeed',
  method: 'post',
  path: '/',
  description:
    'Create a new RSS feed subscription. The feed will be periodically fetched and matching items will be imported as bookmarks.',
  summary: 'Create a new feed',
  tags: ['Feeds'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      description: 'The feed to create.',
      required: true,
      content: {
        'application/json': {
          schema: zCreateFeedBody,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created feed.',
      content: {
        'application/json': {
          schema: feedSchema,
        },
      },
    },
    400: errorJsonResponse('Bad request, e.g. the maximum number of RSS feeds per user has been reached.'),
    401: unauthorizedResponse,
  },
})

const getFeedRoute = createRoute({
  operationId: 'getFeed',
  method: 'get',
  path: '/{feedId}',
  description: 'Retrieve a single RSS feed subscription by its ID.',
  summary: 'Get a single feed',
  tags: ['Feeds'],
  security: bearerSecurity,
  request: {
    params: z.object({ feedId: pathParams.feedId }),
  },
  responses: {
    200: {
      description: 'The requested feed.',
      content: {
        'application/json': {
          schema: feedSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Feed not found.'),
  },
})

const updateFeedRoute = createRoute({
  operationId: 'updateFeed',
  method: 'patch',
  path: '/{feedId}',
  description: 'Update an RSS feed subscription. Only provided fields will be changed.',
  summary: 'Update a feed',
  tags: ['Feeds'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ feedId: pathParams.feedId }),
    body: {
      description: 'The fields to update.',
      required: true,
      content: {
        'application/json': {
          schema: zUpdateFeedSchema.omit({ feedId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated feed.',
      content: {
        'application/json': {
          schema: feedSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Feed not found.'),
  },
})

const deleteFeedRoute = createRoute({
  operationId: 'deleteFeed',
  method: 'delete',
  path: '/{feedId}',
  description: 'Delete an RSS feed subscription. Previously imported bookmarks are not affected.',
  summary: 'Delete a feed',
  tags: ['Feeds'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ feedId: pathParams.feedId }),
  },
  responses: {
    204: { description: 'No content: the feed was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Feed not found.'),
  },
})

const fetchFeedNowRoute = createRoute({
  operationId: 'fetchFeedNow',
  method: 'post',
  path: '/{feedId}/fetch',
  description: 'Trigger an immediate fetch of the RSS feed. The fetch is enqueued and processed asynchronously.',
  summary: 'Trigger a feed fetch',
  tags: ['Feeds'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ feedId: pathParams.feedId }),
  },
  responses: {
    204: { description: 'No content: the fetch has been enqueued.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Feed not found.'),
  },
})

export const feedsRoute = createAuthedOpenApiSubApp()
  .openapi(listFeedsRoute, async c => {
    const result = await feedsService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createFeedRoute, async c => {
    const feed = await feedsService.create(c.var.ctx, c.req.valid('json'))
    return c.json(feed, 201)
  })
  .openapi(getFeedRoute, async c => {
    const { feedId } = c.req.valid('param')
    const feed = await feedsService.get(c.var.ctx, { feedId })
    return c.json(feed, 200)
  })
  .openapi(updateFeedRoute, async c => {
    const { feedId } = c.req.valid('param')
    const feed = await feedsService.update(c.var.ctx, {
      feedId,
      ...c.req.valid('json'),
    })
    return c.json(feed, 200)
  })
  .openapi(deleteFeedRoute, async c => {
    const { feedId } = c.req.valid('param')
    await feedsService.delete(c.var.ctx, { feedId })
    return c.body(null, 204)
  })
  .openapi(fetchFeedNowRoute, async c => {
    const { feedId } = c.req.valid('param')
    await feedsService.fetchNow(c.var.ctx, { feedId })
    return c.body(null, 204)
  })
