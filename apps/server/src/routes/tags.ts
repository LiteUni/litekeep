import { Buffer } from 'node:buffer'
import { createRoute, z } from '@hono/zod-openapi'
import { bookmarksService, tagsService, zMergeTagsSchema } from '@liteuni/litekeep-core'
import { zSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import {
  zCreateTagRequestSchema,
  zTagBasicSchema,
  zTagListQueryParamsSchema,
  zUpdateTagRequestSchema,
} from '@liteuni/litekeep-shared/schemas/tags'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import {
  errorJsonResponse,
  paginatedBookmarksSchema,
  pathParams,
  tagSchema,
  unauthorizedResponse,
} from '../openapi/schemas'
import { adaptPagination, zPagination } from '../utils/pagination'
import { zGetBookmarkQuery } from '../utils/query-params'

const zTagsQuery = zTagListQueryParamsSchema.extend({
  ids: z
    .string()
    .transform(value =>
      value
        .split(',')
        .map(id => id.trim())
        .filter(Boolean),
    )
    .optional()
    .openapi({
      type: 'string',
      description: 'Comma-separated tag IDs to filter by.',
    }),
  sortBy: z.enum(['name', 'usage', 'relevance']).optional(),
})

const listTagsRoute = createRoute({
  operationId: 'listTags',
  method: 'get',
  path: '/',
  description:
    'Retrieve a paginated list of all tags. Supports filtering by name, IDs, attached-by source, and sorting by name, usage count, or relevance.',
  summary: 'Get all tags',
  tags: ['Tags'],
  security: bearerSecurity,
  request: {
    query: zTagsQuery,
  },
  responses: {
    200: {
      description: 'A paginated list of tags with usage counts.',
      content: {
        'application/json': {
          schema: z.object({
            tags: z.array(tagSchema),
            nextCursor: z.string().nullable().describe('Cursor for the next page, or null if no more results.'),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createTagRoute = createRoute({
  operationId: 'createTag',
  method: 'post',
  path: '/',
  description: "Create a new tag. Tag names are normalized (trimmed and converted to the user's preferred tag style).",
  summary: 'Create a new tag',
  tags: ['Tags'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      description: 'The tag name to create.',
      required: true,
      content: {
        'application/json': {
          schema: zCreateTagRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created tag.',
      content: {
        'application/json': {
          schema: zTagBasicSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const mergeTagsRoute = createRoute({
  operationId: 'mergeTags',
  method: 'post',
  path: '/merge',
  description: 'Merge one or more source tags into a target tag.',
  summary: 'Merge tags',
  tags: ['Tags'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zMergeTagsSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Tags merged.',
      content: {
        'application/json': {
          schema: z.object({
            mergedIntoTagId: z.string(),
            deletedTags: z.array(z.string()),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const deleteUnusedTagsRoute = createRoute({
  operationId: 'deleteUnusedTags',
  method: 'delete',
  path: '/unused',
  description: 'Delete all tags not attached to any bookmark.',
  summary: 'Delete unused tags',
  tags: ['Tags'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  responses: {
    200: {
      description: 'Unused tags deleted.',
      content: {
        'application/json': {
          schema: z.object({
            deletedTags: z.number(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getTagRoute = createRoute({
  operationId: 'getTag',
  method: 'get',
  path: '/{tagId}',
  description: 'Retrieve a single tag by its ID, including the number of bookmarks using it.',
  summary: 'Get a single tag',
  tags: ['Tags'],
  security: bearerSecurity,
  request: {
    params: z.object({ tagId: pathParams.tagId }),
  },
  responses: {
    200: {
      description: 'The requested tag with usage statistics.',
      content: {
        'application/json': {
          schema: tagSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Tag not found.'),
  },
})

const updateTagRoute = createRoute({
  operationId: 'updateTag',
  method: 'patch',
  path: '/{tagId}',
  description: 'Rename a tag. The new name will be normalized and trimmed.',
  summary: 'Update a tag',
  tags: ['Tags'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ tagId: pathParams.tagId }),
    body: {
      description: 'The new tag name.',
      required: true,
      content: {
        'application/json': {
          schema: zUpdateTagRequestSchema.omit({ tagId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated tag.',
      content: {
        'application/json': {
          schema: zTagBasicSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Tag not found.'),
  },
})

const deleteTagRoute = createRoute({
  operationId: 'deleteTag',
  method: 'delete',
  path: '/{tagId}',
  description: 'Delete a tag. This removes the tag from all bookmarks it was attached to.',
  summary: 'Delete a tag',
  tags: ['Tags'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ tagId: pathParams.tagId }),
  },
  responses: {
    204: { description: 'No content: the tag was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Tag not found.'),
  },
})

const getTagBookmarksRoute = createRoute({
  operationId: 'getTagBookmarks',
  method: 'get',
  path: '/{tagId}/bookmarks',
  description: 'Retrieve a paginated list of all bookmarks that have the specified tag attached.',
  summary: 'Get bookmarks with a tag',
  tags: ['Tags'],
  security: bearerSecurity,
  request: {
    params: z.object({ tagId: pathParams.tagId }),
    query: z
      .object({
        sortOrder: zSortOrder
          .exclude([zSortOrder.enum.relevance])
          .optional()
          .default(zSortOrder.enum.desc)
          .describe("Sort order by creation date. Defaults to 'desc'."),
      })
      .extend(zPagination.shape)
      .extend(zGetBookmarkQuery.omit({ sortOrder: true }).shape),
  },
  responses: {
    200: {
      description: 'A paginated list of bookmarks that have the specified tag.',
      content: {
        'application/json': {
          schema: paginatedBookmarksSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Tag not found.'),
  },
})

export const tagsRoute = createAuthedOpenApiSubApp()
  .openapi(listTagsRoute, async c => {
    const query = c.req.valid('query')
    const result = await tagsService.list(c.var.ctx, {
      nameContains: query.nameContains,
      ids: query.ids,
      attachedBy: query.attachedBy,
      sortBy: query.sortBy ?? query.sort,
      cursor: query.cursor,
      limit: query.limit,
    })

    return c.json(
      {
        tags: result.tags,
        nextCursor: result.nextCursor ? Buffer.from(JSON.stringify(result.nextCursor)).toString('base64url') : null,
      },
      200,
    )
  })
  .openapi(createTagRoute, async c => {
    const tag = await tagsService.create(c.var.ctx, c.req.valid('json'))
    return c.json(tag, 201)
  })
  .openapi(mergeTagsRoute, async c => {
    const result = await tagsService.merge(c.var.ctx, c.req.valid('json'))
    return c.json(result, 200)
  })
  .openapi(deleteUnusedTagsRoute, async c => {
    const result = await tagsService.deleteUnused(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(getTagRoute, async c => {
    const { tagId } = c.req.valid('param')
    const tag = await tagsService.get(c.var.ctx, { tagId })
    return c.json(tag, 200)
  })
  .openapi(updateTagRoute, async c => {
    const { tagId } = c.req.valid('param')
    const tag = await tagsService.update(c.var.ctx, {
      tagId,
      ...c.req.valid('json'),
    })
    return c.json(tag, 200)
  })
  .openapi(deleteTagRoute, async c => {
    const { tagId } = c.req.valid('param')
    await tagsService.delete(c.var.ctx, { tagId })
    return c.body(null, 204)
  })
  .openapi(getTagBookmarksRoute, async c => {
    const { tagId } = c.req.valid('param')
    const bookmarks = await bookmarksService.getBookmarks(c.var.ctx, {
      tagId,
      ...c.req.valid('query'),
    })
    return c.json(adaptPagination(bookmarks), 200)
  })
