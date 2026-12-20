import { createRoute, z } from '@hono/zod-openapi'
import { highlightsService } from '@liteuni/litekeep-core'
import {
  zHighlightColorSchema,
  zNewHighlightSchema,
  zUpdateHighlightSchema,
} from '@liteuni/litekeep-shared/schemas/highlights'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import {
  errorJsonResponse,
  highlightSchema,
  paginatedHighlightsSchema,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'
import { adaptPagination, zPagination } from '../utils/pagination'

const listHighlightsRoute = createRoute({
  operationId: 'listHighlights',
  method: 'get',
  path: '/',
  description: 'Retrieve a paginated list of all highlights across all bookmarks for the authenticated user.',
  summary: 'Get all highlights',
  tags: ['Highlights'],
  security: bearerSecurity,
  request: {
    query: zPagination.extend({
      color: zHighlightColorSchema.optional().describe('Filter highlights by color.'),
    }),
  },
  responses: {
    200: {
      description: 'A paginated list of highlights.',
      content: {
        'application/json': {
          schema: paginatedHighlightsSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const searchHighlightsRoute = createRoute({
  operationId: 'searchHighlights',
  method: 'get',
  path: '/search',
  description: 'Search highlights by text or note.',
  summary: 'Search highlights',
  tags: ['Highlights'],
  security: bearerSecurity,
  request: {
    query: zPagination.extend({
      q: z.string().describe('Search query string.'),
      color: zHighlightColorSchema.optional().describe('Filter highlights by color.'),
    }),
  },
  responses: {
    200: {
      description: 'A paginated list of matching highlights.',
      content: {
        'application/json': {
          schema: paginatedHighlightsSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createHighlightRoute = createRoute({
  operationId: 'createHighlight',
  method: 'post',
  path: '/',
  description:
    "Create a new text highlight on a bookmark. Highlights are defined by character offsets within the bookmark's content and support color coding.",
  summary: 'Create a new highlight',
  tags: ['Highlights'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      description: 'The highlight to create, including the bookmark ID, text offsets, and optional color/note.',
      required: true,
      content: {
        'application/json': {
          schema: zNewHighlightSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created highlight.',
      content: {
        'application/json': {
          schema: highlightSchema,
        },
      },
    },
    400: errorJsonResponse('Bad request: invalid offsets or missing required fields.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found: the specified bookmarkId does not exist.'),
  },
})

const getHighlightRoute = createRoute({
  operationId: 'getHighlight',
  method: 'get',
  path: '/{highlightId}',
  description: 'Retrieve a single highlight by its ID.',
  summary: 'Get a single highlight',
  tags: ['Highlights'],
  security: bearerSecurity,
  request: {
    params: z.object({ highlightId: pathParams.highlightId }),
  },
  responses: {
    200: {
      description: 'The requested highlight.',
      content: {
        'application/json': {
          schema: highlightSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Highlight not found.'),
  },
})

const updateHighlightRoute = createRoute({
  operationId: 'updateHighlight',
  method: 'patch',
  path: '/{highlightId}',
  description: 'Partially update a highlight. Supports changing the color or note.',
  summary: 'Update a highlight',
  tags: ['Highlights'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ highlightId: pathParams.highlightId }),
    body: {
      description: 'The fields to update. Only the fields you want to change need to be provided.',
      required: true,
      content: {
        'application/json': {
          schema: zUpdateHighlightSchema.omit({ highlightId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated highlight.',
      content: {
        'application/json': {
          schema: highlightSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Highlight not found.'),
  },
})

const deleteHighlightRoute = createRoute({
  operationId: 'deleteHighlight',
  method: 'delete',
  path: '/{highlightId}',
  description: 'Delete a highlight by its ID.',
  summary: 'Delete a highlight',
  tags: ['Highlights'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ highlightId: pathParams.highlightId }),
  },
  responses: {
    200: {
      description: 'The deleted highlight is returned.',
      content: {
        'application/json': {
          schema: highlightSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Highlight not found.'),
  },
})

export const highlightsRoute = createAuthedOpenApiSubApp()
  .openapi(listHighlightsRoute, async c => {
    const result = await highlightsService.getAll(c.var.ctx, c.req.valid('query'))
    return c.json(adaptPagination(result), 200)
  })
  .openapi(searchHighlightsRoute, async c => {
    const { q, ...rest } = c.req.valid('query')
    const result = await highlightsService.search(c.var.ctx, {
      text: q,
      ...rest,
    })
    return c.json(adaptPagination(result), 200)
  })
  .openapi(createHighlightRoute, async c => {
    const highlight = await highlightsService.create(c.var.ctx, c.req.valid('json'))
    return c.json(highlight, 201)
  })
  .openapi(getHighlightRoute, async c => {
    const { highlightId } = c.req.valid('param')
    const highlight = await highlightsService.get(c.var.ctx, { highlightId })
    return c.json(highlight, 200)
  })
  .openapi(updateHighlightRoute, async c => {
    const { highlightId } = c.req.valid('param')
    const highlight = await highlightsService.update(c.var.ctx, {
      highlightId,
      ...c.req.valid('json'),
    })
    return c.json(highlight, 200)
  })
  .openapi(deleteHighlightRoute, async c => {
    const { highlightId } = c.req.valid('param')
    const highlight = await highlightsService.delete(c.var.ctx, { highlightId })
    return c.json(highlight, 200)
  })
