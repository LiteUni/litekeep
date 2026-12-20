import { createRoute, z } from '@hono/zod-openapi'
import {
  adminService,
  zPurgeBookmarksOverQuotaInputSchema,
  zRecrawlLinksInputSchema,
  zReRunInferenceInputSchema,
  zSystemAdminMaintenanceTaskSchema,
} from '@liteuni/litekeep-core'
import { PASSWORD_MAX_LENGTH } from '@liteuni/litekeep-shared/constants'
import {
  updateUserSchema,
  zAdminCreateUserSchema,
  zAdminJobModifiedWithinSecondsSchema,
} from '@liteuni/litekeep-shared/schemas/admin'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAdminOpenApiSubApp, registerOptionalJsonRoute } from '../openapi/hono'
import {
  adminBookmarkDebugInfoSchema,
  adminUserSchema,
  errorJsonResponse,
  forbiddenAdminResponse,
  pathParams,
  successResponse,
  unauthorizedResponse,
} from '../openapi/schemas'

const zUsersQuery = z.object({
  id: z.string().optional().describe('Look up a single user by user ID.'),
  email: z.string().trim().toLowerCase().email().optional().describe('Look up a single user by email address.'),
})

const zResetPasswordBody = z
  .object({
    newPassword: z.string().min(8).max(PASSWORD_MAX_LENGTH),
    newPasswordConfirm: z.string(),
  })
  .refine(data => data.newPassword === data.newPasswordConfirm, {
    message: "Passwords don't match",
    path: ['newPasswordConfirm'],
  })

const zReindexJobBody = z.object({
  modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
})

const zEmbeddingsJobBody = z.object({
  status: z.enum(['failure', 'pending', 'all']).default('all'),
  modifiedWithinSeconds: zAdminJobModifiedWithinSecondsSchema.optional(),
})

const zPurgeOverQuotaBody = zPurgeBookmarksOverQuotaInputSchema.omit({ userId: true })

const serviceConnectionStatusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  pluginName: z.string().optional(),
  error: z.string().optional(),
})

const getAdminStatsRoute = createRoute({
  operationId: 'getAdminStats',
  method: 'get',
  path: '/stats',
  description: 'Retrieve system-wide counts of users and bookmarks. Requires admin role.',
  summary: 'Get system stats',
  tags: ['Admin'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'System statistics.',
      content: {
        'application/json': {
          schema: z.object({
            numUsers: z.number(),
            numBookmarks: z.number(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const getAdminNoticesRoute = createRoute({
  operationId: 'getAdminNotices',
  method: 'get',
  path: '/notices',
  description: 'Retrieve administrative notices. Requires admin role.',
  summary: 'Get admin notices',
  tags: ['Admin'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Administrative notices payload.',
      content: {
        'application/json': {
          schema: z.object({}).loose(),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const getAdminConnectionsRoute = createRoute({
  operationId: 'getAdminConnections',
  method: 'get',
  path: '/connections',
  description:
    'Check connectivity to search, browser, queue, vector store, storage, and AI backends. Requires admin role.',
  summary: 'Get service connection statuses',
  tags: ['Admin'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Connection status for each backend service.',
      content: {
        'application/json': {
          schema: z.object({
            searchEngine: serviceConnectionStatusSchema,
            browser: serviceConnectionStatusSchema,
            queue: serviceConnectionStatusSchema,
            vectorStore: serviceConnectionStatusSchema,
            storage: serviceConnectionStatusSchema,
            ai: serviceConnectionStatusSchema,
          }),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const getAdminUsersStatsRoute = createRoute({
  operationId: 'getAdminUsersStats',
  method: 'get',
  path: '/users/stats',
  description: 'Retrieve per-user bookmark counts and asset sizes keyed by user ID. Requires admin role.',
  summary: 'Get per-user stats',
  tags: ['Admin'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Bookmark count and asset size stats keyed by user ID.',
      content: {
        'application/json': {
          schema: z.record(
            z.string(),
            z.object({
              numBookmarks: z.number(),
              assetSizes: z.number(),
            }),
          ),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const listAdminUsersRoute = createRoute({
  operationId: 'listAdminUsers',
  method: 'get',
  path: '/users',
  description: 'List all users, or look up a single user by email or id. Requires admin role.',
  summary: 'List or lookup users',
  tags: ['Admin'],
  security: bearerSecurity,
  request: {
    query: zUsersQuery,
  },
  responses: {
    200: {
      description: 'List of all users, or a single matching user.',
      content: {
        'application/json': {
          schema: z.union([
            z.object({
              users: z.array(adminUserSchema),
            }),
            adminUserSchema,
          ]),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const createAdminUserRoute = createRoute({
  operationId: 'createAdminUser',
  method: 'post',
  path: '/users',
  description: 'Create a new user account. Requires admin role.',
  summary: 'Create user',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zAdminCreateUserSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The newly created user.',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string(),
            name: z.string(),
            email: z.string(),
            role: z.enum(['user', 'admin']).nullable(),
          }),
        },
      },
    },
    400: errorJsonResponse('Invalid user details or user already exists.'),
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const getAdminUserRoute = createRoute({
  operationId: 'getAdminUser',
  method: 'get',
  path: '/users/{userId}',
  description: 'Retrieve a user by ID. Requires admin role.',
  summary: 'Get user',
  tags: ['Admin'],
  security: bearerSecurity,
  request: {
    params: z.object({ userId: pathParams.userId }),
  },
  responses: {
    200: {
      description: 'User details.',
      content: {
        'application/json': {
          schema: adminUserSchema,
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const updateAdminUserRoute = createRoute({
  operationId: 'updateAdminUser',
  method: 'patch',
  path: '/users/{userId}',
  description: 'Update user role, quotas, or browser crawling setting. Requires admin role.',
  summary: 'Update user settings',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ userId: pathParams.userId }),
    body: {
      description: 'The updated user settings.',
      required: true,
      content: {
        'application/json': {
          schema: updateUserSchema.omit({ userId: true }),
        },
      },
    },
  },
  responses: {
    200: successResponse,
    400: errorJsonResponse('Bad request.'),
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const deleteAdminUserRoute = createRoute({
  operationId: 'deleteAdminUser',
  method: 'delete',
  path: '/users/{userId}',
  description: 'Delete a user account. Requires admin role.',
  summary: 'Delete user',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ userId: pathParams.userId }),
  },
  responses: {
    204: { description: 'User deleted.' },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const resetAdminUserPasswordRoute = createRoute({
  operationId: 'resetAdminUserPassword',
  method: 'post',
  path: '/users/{userId}/reset-password',
  description: "Reset a user's password. Requires admin role.",
  summary: 'Reset user password',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ userId: pathParams.userId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zResetPasswordBody,
        },
      },
    },
  },
  responses: {
    200: successResponse,
    400: errorJsonResponse('Validation failed or passwords do not match.'),
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const purgeAdminUserOverQuotaRoute = createRoute({
  operationId: 'purgeAdminUserOverQuota',
  method: 'post',
  path: '/users/{userId}/purge-over-quota',
  description: 'Purge bookmarks exceeding the user bookmark quota, or run a dry run preview. Requires admin role.',
  summary: 'Purge bookmarks over quota',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ userId: pathParams.userId }),
    body: {
      required: false,
      content: {
        'application/json': {
          schema: zPurgeOverQuotaBody,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Quota purge summary.',
      content: {
        'application/json': {
          schema: z.object({
            numBookmarks: z.number(),
            bookmarkQuota: z.number().nullable(),
            numBookmarksToDelete: z.number(),
            enqueued: z.boolean(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('User not found.'),
  },
})

const getAdminJobsStatsRoute = createRoute({
  operationId: 'getAdminJobsStats',
  method: 'get',
  path: '/jobs/stats',
  description: 'Retrieve background queue depth and pending/failed counts across all workers. Requires admin role.',
  summary: 'Get background job stats',
  tags: ['Admin'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Background job statistics.',
      content: {
        'application/json': {
          schema: z.object({
            crawlStats: z.object({ queued: z.number(), pending: z.number(), failed: z.number() }),
            inferenceStats: z.object({ queued: z.number(), pending: z.number(), failed: z.number() }),
            indexingStats: z.object({ queued: z.number() }),
            embeddingsStats: z.object({ queued: z.number(), pending: z.number(), failed: z.number() }),
            adminMaintenanceStats: z.object({ queued: z.number() }),
            videoStats: z.object({ queued: z.number() }),
            webhookStats: z.object({ queued: z.number() }),
            assetPreprocessingStats: z.object({ queued: z.number() }),
            feedStats: z.object({ queued: z.number() }),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const triggerInferenceJobsRoute = createRoute({
  operationId: 'triggerInferenceJobs',
  method: 'post',
  path: '/jobs/trigger/inference',
  description: 'Enqueue AI tagging/summarization inference jobs for bookmarks. Requires admin role.',
  summary: 'Trigger AI inference jobs',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zReRunInferenceInputSchema,
        },
      },
    },
  },
  responses: {
    200: successResponse,
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const triggerAdminMaintenanceTaskRoute = createRoute({
  operationId: 'triggerAdminMaintenanceTask',
  method: 'post',
  path: '/maintenance',
  description: 'Enqueue a system maintenance task. Requires admin role.',
  summary: 'Trigger admin maintenance task',
  tags: ['Admin'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zSystemAdminMaintenanceTaskSchema,
        },
      },
    },
  },
  responses: {
    200: successResponse,
    400: errorJsonResponse('Invalid maintenance task.'),
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const getAdminBookmarkDebugInfoRoute = createRoute({
  operationId: 'getAdminBookmarkDebugInfo',
  method: 'get',
  path: '/bookmarks/{bookmarkId}/debug',
  description: 'Inspect crawl, asset, and processing debug metadata for any bookmark. Requires admin role.',
  summary: 'Get bookmark debug info',
  tags: ['Admin'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'Bookmark debug information.',
      content: {
        'application/json': {
          schema: adminBookmarkDebugInfoSchema,
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

export const adminRoute = createAdminOpenApiSubApp()
  .openapi(getAdminStatsRoute, async c => {
    const stats = await adminService.stats(c.var.ctx)
    return c.json(stats, 200)
  })
  .openapi(getAdminNoticesRoute, c => {
    const notices = adminService.getAdminNotices(c.var.ctx)
    return c.json(notices, 200)
  })
  .openapi(getAdminConnectionsRoute, async c => {
    const connections = await adminService.checkConnections(c.var.ctx)
    return c.json(connections, 200)
  })
  .openapi(getAdminUsersStatsRoute, async c => {
    const stats = await adminService.userStats(c.var.ctx)
    return c.json(stats, 200)
  })
  .openapi(listAdminUsersRoute, async c => {
    const query = c.req.valid('query')
    if (query.id !== undefined) {
      const user = await adminService.getUser(c.var.ctx, { id: query.id })
      return c.json(user, 200)
    }
    if (query.email !== undefined) {
      const user = await adminService.getUser(c.var.ctx, { email: query.email })
      return c.json(user, 200)
    }
    const result = await adminService.listUsers(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createAdminUserRoute, async c => {
    const user = await adminService.createUser(c.var.ctx, c.req.valid('json'))
    return c.json(user, 201)
  })
  .openapi(getAdminUserRoute, async c => {
    const { userId } = c.req.valid('param')
    const user = await adminService.getUser(c.var.ctx, { id: userId })
    return c.json(user, 200)
  })
  .openapi(updateAdminUserRoute, async c => {
    const { userId } = c.req.valid('param')
    await adminService.updateUser(c.var.ctx, {
      userId,
      ...c.req.valid('json'),
    })
    return c.json({ success: true }, 200)
  })
  .openapi(deleteAdminUserRoute, async c => {
    const { userId } = c.req.valid('param')
    await adminService.deleteUser(c.var.ctx, { userId })
    return c.body(null, 204)
  })
  .openapi(resetAdminUserPasswordRoute, async c => {
    const { userId } = c.req.valid('param')
    await adminService.resetPassword(c.var.ctx, {
      userId,
      ...c.req.valid('json'),
    })
    return c.json({ success: true }, 200)
  })
  .openapi(getAdminJobsStatsRoute, async c => {
    const stats = await adminService.backgroundJobsStats(c.var.ctx)
    return c.json(stats, 200)
  })
  .openapi(triggerInferenceJobsRoute, async c => {
    await adminService.reRunInferenceOnAllBookmarks(c.var.ctx, c.req.valid('json'))
    return c.json({ success: true }, 200)
  })
  .openapi(triggerAdminMaintenanceTaskRoute, async c => {
    await adminService.runAdminMaintenanceTask(c.var.ctx, c.req.valid('json'))
    return c.json({ success: true }, 200)
  })
  .openapi(getAdminBookmarkDebugInfoRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const info = await adminService.getBookmarkDebugInfo(c.var.ctx, { bookmarkId })
    return c.json(info, 200)
  })

registerOptionalJsonRoute(adminRoute, purgeAdminUserOverQuotaRoute, zPurgeOverQuotaBody, async (c, body) => {
  const userId = c.req.param('userId')!
  const result = await adminService.purgeBookmarksOverQuota(c.var.ctx, {
    userId,
    ...body,
  })
  return c.json(result, 200)
})

function registerOptionalJobTrigger<S extends z.ZodType>(options: {
  slug: string
  operationId: string
  summary: string
  description: string
  bodySchema: S
  run: (ctx: Parameters<typeof adminService.stats>[0], body: z.output<S>) => Promise<unknown>
}) {
  const jobRoute = createRoute({
    operationId: options.operationId,
    method: 'post',
    path: `/jobs/trigger/${options.slug}`,
    description: options.description,
    summary: options.summary,
    tags: ['Admin'],
    security: bearerSecurity,
    middleware: [rejectMutationInReadOnlyMode],
    request: {
      body: {
        required: false,
        content: {
          'application/json': {
            schema: options.bodySchema,
          },
        },
      },
    },
    responses: {
      200: successResponse,
      401: unauthorizedResponse,
      403: forbiddenAdminResponse,
    },
  })
  registerOptionalJsonRoute(adminRoute, jobRoute, options.bodySchema, async (c, body) => {
    await options.run(c.var.ctx, body)
    return c.json({ success: true }, 200)
  })
}

registerOptionalJobTrigger({
  slug: 'recrawl',
  operationId: 'triggerRecrawlBookmarks',
  summary: 'Trigger recrawl bookmarks',
  description: 'Re-enqueue link crawling for bookmarks in the system. Requires admin role.',
  bodySchema: zRecrawlLinksInputSchema,
  run: async (ctx, body) => adminService.recrawlLinks(ctx, body),
})
registerOptionalJobTrigger({
  slug: 'reindex',
  operationId: 'triggerReindexBookmarks',
  summary: 'Trigger reindex bookmarks',
  description: 'Trigger full search re-indexing across bookmarks. Requires admin role.',
  bodySchema: zReindexJobBody,
  run: async (ctx, body) => adminService.reindexAllBookmarks(ctx, body),
})
registerOptionalJobTrigger({
  slug: 'embeddings',
  operationId: 'triggerEmbeddingJobs',
  summary: 'Trigger embedding generation jobs',
  description: 'Enqueue vector embedding generation jobs for bookmarks. Requires admin role.',
  bodySchema: zEmbeddingsJobBody,
  run: async (ctx, body) => adminService.regenerateAllBookmarkEmbeddings(ctx, body),
})
registerOptionalJobTrigger({
  slug: 'reprocess-assets',
  operationId: 'triggerReprocessAssetsJobs',
  summary: 'Trigger asset reprocessing jobs',
  description: 'Enqueue asset preprocessing jobs for bookmarks. Requires admin role.',
  bodySchema: zReindexJobBody,
  run: async (ctx, body) => adminService.reprocessAssetsFixMode(ctx, body),
})

const bookmarkAdminActions = [
  {
    slug: 'recrawl',
    method: 'adminRecrawlBookmark',
    operationId: 'adminRecrawlBookmark',
    summary: 'Admin recrawl bookmark',
  },
  {
    slug: 'reindex',
    method: 'adminReindexBookmark',
    operationId: 'adminReindexBookmark',
    summary: 'Admin reindex bookmark',
  },
  {
    slug: 'regenerate-embedding',
    method: 'adminRegenerateBookmarkEmbedding',
    operationId: 'adminRegenerateBookmarkEmbedding',
    summary: 'Admin regenerate bookmark embedding',
  },
  { slug: 'retag', method: 'adminRetagBookmark', operationId: 'adminRetagBookmark', summary: 'Admin retag bookmark' },
  {
    slug: 'resummarize',
    method: 'adminResummarizeBookmark',
    operationId: 'adminResummarizeBookmark',
    summary: 'Admin resummarize bookmark',
  },
] as const

for (const action of bookmarkAdminActions) {
  const actionRoute = createRoute({
    operationId: action.operationId,
    method: 'post',
    path: `/bookmarks/{bookmarkId}/${action.slug}`,
    description: `Run ${action.slug} for a specific bookmark. Requires admin role.`,
    summary: action.summary,
    tags: ['Admin'],
    security: bearerSecurity,
    middleware: [rejectMutationInReadOnlyMode],
    request: {
      params: z.object({ bookmarkId: pathParams.bookmarkId }),
    },
    responses: {
      200: successResponse,
      401: unauthorizedResponse,
      403: forbiddenAdminResponse,
      404: errorJsonResponse('Bookmark not found.'),
    },
  })
  adminRoute.openapi(actionRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    await adminService[action.method](c.var.ctx, { bookmarkId })
    return c.json({ success: true }, 200)
  })
}
