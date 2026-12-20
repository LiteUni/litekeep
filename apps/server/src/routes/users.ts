import { createRoute, z } from '@hono/zod-openapi'
import { usersService } from '@liteuni/litekeep-core'
import {
  zUpdateUserProfileSchema,
  zUpdateUserSettingsSchema,
  zUserBookmarkCountsResponseSchema,
  zUserSettingsSchema,
  zUserStatsResponseSchema,
  zWhoAmIResponseSchema,
  zWrappedStatsResponseSchema,
} from '@liteuni/litekeep-shared/schemas/users'
import { apiKeyScopeMiddleware } from '../middlewares/api-key-scopes'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp, registerOptionalJsonRoute } from '../openapi/hono'
import { errorJsonResponse, multipartUploadSchema, unauthorizedResponse } from '../openapi/schemas'
import { uploadAsset, uploadBodyLimit } from '../utils/upload'

const zDeleteAccountSchema = z.object({
  password: z.string().optional(),
})

const zUpdateAvatarSchema = z.object({
  assetId: z.string().nullable(),
})

const getCurrentUserRoute = createRoute({
  operationId: 'getCurrentUser',
  method: 'get',
  path: '/me',
  description:
    'Retrieve profile information for the currently authenticated user, including their name, email, avatar, and role.',
  summary: 'Get current user info',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: "The current user's profile information.",
      content: {
        'application/json': {
          schema: zWhoAmIResponseSchema.extend({
            role: z.enum(['user', 'admin']).nullable().optional(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserStatsRoute = createRoute({
  operationId: 'getCurrentUserStats',
  method: 'get',
  path: '/me/stats',
  description:
    'Retrieve usage statistics for the currently authenticated user, including bookmark counts by type, ' +
    'top domains, tag usage, bookmarking activity patterns, and storage usage.',
  summary: 'Get current user stats',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Detailed usage statistics for the current user.',
      content: {
        'application/json': {
          schema: zUserStatsResponseSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserBookmarkCountsRoute = createRoute({
  operationId: 'getCurrentUserBookmarkCounts',
  method: 'get',
  path: '/me/bookmark-counts',
  description: 'Retrieve summary bookmark counts for the current user.',
  summary: 'Get bookmark counts',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Bookmark counts.',
      content: {
        'application/json': {
          schema: zUserBookmarkCountsResponseSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserStorageRoute = createRoute({
  operationId: 'getCurrentUserStorage',
  method: 'get',
  path: '/me/storage',
  description: 'Retrieve storage usage and quota summary for the current user.',
  summary: 'Get storage usage',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Storage usage summary.',
      content: {
        'application/json': {
          schema: z.object({
            totalAssetSize: z.number(),
            storageQuota: z.number().nullable(),
            totalAssets: z.number(),
            assetsByType: z.array(
              z.object({
                type: z.string(),
                count: z.number(),
                totalSize: z.number(),
              }),
            ),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserHasWrappedRoute = createRoute({
  operationId: 'getCurrentUserHasWrapped',
  method: 'get',
  path: '/me/has-wrapped',
  description: 'Check whether wrapped year-in-review stats are available for the current user.',
  summary: 'Check wrapped availability',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Wrapped availability.',
      content: {
        'application/json': {
          schema: z.object({
            hasWrapped: z.boolean(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserWrappedRoute = createRoute({
  operationId: 'getCurrentUserWrapped',
  method: 'get',
  path: '/me/wrapped',
  description: 'Retrieve wrapped year-in-review stats for the current user.',
  summary: 'Get wrapped stats',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Wrapped statistics.',
      content: {
        'application/json': {
          schema: zWrappedStatsResponseSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getCurrentUserSettingsRoute = createRoute({
  operationId: 'getCurrentUserSettings',
  method: 'get',
  path: '/me/settings',
  description: 'Retrieve settings for the currently authenticated user.',
  summary: 'Get user settings',
  tags: ['Users'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'User settings.',
      content: {
        'application/json': {
          schema: zUserSettingsSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const updateCurrentUserSettingsRoute = createRoute({
  operationId: 'updateCurrentUserSettings',
  method: 'patch',
  path: '/me/settings',
  description: 'Update settings for the currently authenticated user.',
  summary: 'Update user settings',
  tags: ['Users'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateUserSettingsSchema,
        },
      },
    },
  },
  responses: {
    204: { description: 'Settings updated.' },
    401: unauthorizedResponse,
  },
})

const updateCurrentUserProfileRoute = createRoute({
  operationId: 'updateCurrentUserProfile',
  method: 'patch',
  path: '/me/profile',
  description: "Update the current user's profile name.",
  summary: 'Update current user profile',
  tags: ['Users'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateUserProfileSchema,
        },
      },
    },
  },
  responses: {
    204: { description: 'Profile updated.' },
    401: unauthorizedResponse,
  },
})

const updateCurrentUserAvatarRoute = createRoute({
  operationId: 'updateCurrentUserAvatar',
  method: 'patch',
  path: '/me/avatar',
  description: "Set or clear the current user's avatar asset.",
  summary: 'Update user avatar',
  tags: ['Users'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateAvatarSchema,
        },
      },
    },
  },
  responses: {
    204: { description: 'Avatar updated.' },
    401: unauthorizedResponse,
  },
})

const uploadCurrentUserAvatarRoute = createRoute({
  operationId: 'uploadCurrentUserAvatar',
  method: 'post',
  path: '/me/avatar',
  description: "Upload an image file and set it as the current user's avatar.",
  summary: 'Upload user avatar',
  tags: ['Users'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode, apiKeyScopeMiddleware('users', 'readwrite'), uploadBodyLimit],
  request: {
    body: {
      description: 'Multipart form containing the avatar file under `file` or `image`.',
      required: true,
      content: {
        'multipart/form-data': {
          schema: multipartUploadSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The uploaded avatar asset ID.',
      content: {
        'application/json': {
          schema: z.object({
            assetId: z.string(),
          }),
        },
      },
    },
    400: errorJsonResponse('Invalid avatar upload request.'),
    401: unauthorizedResponse,
  },
})

const deleteCurrentUserRoute = createRoute({
  operationId: 'deleteCurrentUser',
  method: 'delete',
  path: '/me',
  description: 'Permanently delete the currently authenticated user account.',
  summary: 'Delete current user account',
  tags: ['Users'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: false,
      content: {
        'application/json': {
          schema: zDeleteAccountSchema,
        },
      },
    },
  },
  responses: {
    204: { description: 'Account deleted.' },
    401: unauthorizedResponse,
  },
})

export const usersRoute = createAuthedOpenApiSubApp()
  .openapi(getCurrentUserRoute, async c => {
    const user = await usersService.whoami(c.var.ctx)
    return c.json(user, 200)
  })
  .openapi(getCurrentUserStatsRoute, async c => {
    const stats = await usersService.stats(c.var.ctx)
    return c.json(stats, 200)
  })
  .openapi(getCurrentUserBookmarkCountsRoute, async c => {
    const counts = await usersService.bookmarkCounts(c.var.ctx)
    return c.json(counts, 200)
  })
  .openapi(getCurrentUserStorageRoute, async c => {
    const storage = await usersService.getStorageStats(c.var.ctx)
    return c.json(storage, 200)
  })
  .openapi(getCurrentUserHasWrappedRoute, async c => {
    const hasWrapped = await usersService.hasWrapped(c.var.ctx)
    return c.json({ hasWrapped }, 200)
  })
  .openapi(getCurrentUserWrappedRoute, async c => {
    const wrapped = await usersService.wrapped(c.var.ctx)
    return c.json(wrapped, 200)
  })
  .openapi(getCurrentUserSettingsRoute, async c => {
    const settings = await usersService.settings(c.var.ctx)
    return c.json(settings, 200)
  })
  .openapi(updateCurrentUserSettingsRoute, async c => {
    await usersService.updateSettings(c.var.ctx, c.req.valid('json'))
    return c.body(null, 204)
  })
  .openapi(updateCurrentUserProfileRoute, async c => {
    await usersService.updateProfile(c.var.ctx, c.req.valid('json'))
    return c.body(null, 204)
  })
  .openapi(updateCurrentUserAvatarRoute, async c => {
    await usersService.updateAvatar(c.var.ctx, c.req.valid('json'))
    return c.body(null, 204)
  })
  .openapi(uploadCurrentUserAvatarRoute, async c => {
    const uploaded = await uploadAsset(c.var.ctx.user, c.var.ctx.db, c.req.valid('form'))
    await usersService.updateAvatar(c.var.ctx, { assetId: uploaded.assetId })
    return c.json({ assetId: uploaded.assetId }, 200)
  })

registerOptionalJsonRoute(usersRoute, deleteCurrentUserRoute, zDeleteAccountSchema, async (c, body) => {
  await usersService.deleteAccount(c.var.ctx, body)
  return c.body(null, 204)
})
