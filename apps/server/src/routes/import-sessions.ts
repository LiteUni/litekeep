import { createRoute, z } from '@hono/zod-openapi'
import {
  importSessionsService,
  zGetImportSessionResultsSchema,
  zStageImportedBookmarksSchema,
} from '@liteuni/litekeep-core'
import {
  DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE,
  MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE,
} from '@liteuni/litekeep-shared/constants'
import {
  zCreateImportSessionRequestSchema,
  zListImportSessionsResponseSchema,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import {
  errorJsonResponse,
  importSessionWithStatsSchema,
  importStagingBookmarkSchema,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'

const zStageBookmarksBody = z.object({
  bookmarks: z
    .array(
      zStageImportedBookmarksSchema.shape.bookmarks.element.extend({
        sourceAddedAt: z
          .union([z.number(), z.string()])
          .transform((val, ctx) => {
            const date = new Date(val)
            if (Number.isNaN(date.getTime())) {
              ctx.addIssue({ code: 'custom', message: 'Invalid date' })
              return z.NEVER
            }
            return date
          })
          .optional(),
      }),
    )
    .max(50),
})

const zImportSessionResultsQuery = zGetImportSessionResultsSchema.omit({ importSessionId: true }).extend({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE)
    .optional()
    .default(DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE),
})

const listImportSessionsRoute = createRoute({
  operationId: 'listImportSessions',
  method: 'get',
  path: '/',
  description: 'Retrieve all bookmark import sessions and their progress stats.',
  summary: 'List import sessions',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of import sessions with stats.',
      content: {
        'application/json': {
          schema: zListImportSessionsResponseSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createImportSessionRoute = createRoute({
  operationId: 'createImportSession',
  method: 'post',
  path: '/',
  description: 'Create a new import session in staging state.',
  summary: 'Create import session',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zCreateImportSessionRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The ID of the created import session.',
      content: {
        'application/json': {
          schema: z.object({ id: z.string() }),
        },
      },
    },
    400: errorJsonResponse('Invalid request or root list cannot be used.'),
    401: unauthorizedResponse,
  },
})

const getImportSessionRoute = createRoute({
  operationId: 'getImportSession',
  method: 'get',
  path: '/{id}',
  description: 'Retrieve an import session and its processing counts.',
  summary: 'Get import session',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  request: {
    params: z.object({ id: pathParams.importSessionId }),
  },
  responses: {
    200: {
      description: 'Import session with stats.',
      content: {
        'application/json': {
          schema: importSessionWithStatsSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Import session not found.'),
  },
})

const deleteImportSessionRoute = createRoute({
  operationId: 'deleteImportSession',
  method: 'delete',
  path: '/{id}',
  description: 'Delete an import session.',
  summary: 'Delete import session',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ id: pathParams.importSessionId }),
  },
  responses: {
    200: {
      description: 'Import session deleted.',
      content: {
        'application/json': {
          schema: z.object({ success: z.boolean() }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Import session not found.'),
  },
})

const stageImportSessionBookmarksRoute = createRoute({
  operationId: 'stageImportSessionBookmarks',
  method: 'post',
  path: '/{id}/bookmarks',
  description: 'Stage up to 50 bookmarks into an import session before finalizing.',
  summary: 'Stage bookmarks for import',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ id: pathParams.importSessionId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zStageBookmarksBody,
        },
      },
    },
  },
  responses: {
    204: { description: 'Bookmarks staged.' },
    400: errorJsonResponse('Session is not in staging status or payload is invalid.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Import session not found.'),
  },
})

const getImportSessionResultsRoute = createRoute({
  operationId: 'getImportSessionResults',
  method: 'get',
  path: '/{id}/results',
  description: 'Retrieve paginated per-bookmark results for an import session.',
  summary: 'Get import session results',
  tags: ['Import Sessions'],
  security: bearerSecurity,
  request: {
    params: z.object({ id: pathParams.importSessionId }),
    query: zImportSessionResultsQuery,
  },
  responses: {
    200: {
      description: 'Paginated staging bookmark results.',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(importStagingBookmarkSchema),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Import session not found.'),
  },
})

export const importSessionsRoute = createAuthedOpenApiSubApp()
  .openapi(listImportSessionsRoute, async c => {
    const result = await importSessionsService.listImportSessions(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createImportSessionRoute, async c => {
    const created = await importSessionsService.createImportSession(c.var.ctx, c.req.valid('json'))
    return c.json(created, 201)
  })
  .openapi(getImportSessionRoute, async c => {
    const { id: importSessionId } = c.req.valid('param')
    const session = await importSessionsService.getImportSessionStats(c.var.ctx, { importSessionId })
    return c.json(session, 200)
  })
  .openapi(deleteImportSessionRoute, async c => {
    const { id: importSessionId } = c.req.valid('param')
    const result = await importSessionsService.deleteImportSession(c.var.ctx, { importSessionId })
    return c.json(result, 200)
  })
  .openapi(stageImportSessionBookmarksRoute, async c => {
    const { id: importSessionId } = c.req.valid('param')
    await importSessionsService.stageImportedBookmarks(c.var.ctx, {
      importSessionId,
      ...c.req.valid('json'),
    })
    return c.body(null, 204)
  })
  .openapi(getImportSessionResultsRoute, async c => {
    const { id: importSessionId } = c.req.valid('param')
    const result = await importSessionsService.getImportSessionResults(c.var.ctx, {
      importSessionId,
      ...c.req.valid('query'),
    })
    return c.json(result, 200)
  })

const stateActionSpecs = [
  ['finalize', 'finalizeImportStaging'],
  ['pause', 'pauseImportSession'],
  ['resume', 'resumeImportSession'],
] as const

for (const [action, method] of stateActionSpecs) {
  const opSuffix = action.charAt(0).toUpperCase() + action.slice(1)
  const actionRoute = createRoute({
    operationId: `${action}ImportSession`,
    method: 'post',
    path: `/{id}/${action}`,
    description: `${opSuffix} processing of an import session.`,
    summary: `${opSuffix} import session`,
    tags: ['Import Sessions'],
    security: bearerSecurity,
    middleware: [rejectMutationInReadOnlyMode],
    request: {
      params: z.object({ id: pathParams.importSessionId }),
    },
    responses: {
      204: { description: `Import session ${action} requested.` },
      400: errorJsonResponse('Invalid state transition.'),
      401: unauthorizedResponse,
      404: errorJsonResponse('Import session not found.'),
    },
  })
  importSessionsRoute.openapi(actionRoute, async c => {
    const { id: importSessionId } = c.req.valid('param')
    await importSessionsService[method](c.var.ctx, { importSessionId })
    return c.body(null, 204)
  })
}
