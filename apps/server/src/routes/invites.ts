import { $, createRoute, z } from '@hono/zod-openapi'
import { invitesService, zAcceptInviteSchema, zCreateInviteSchema } from '@liteuni/litekeep-core'
import { adminAuthMiddleware } from '../middlewares/auth'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createOpenApiSubApp } from '../openapi/hono'
import {
  errorJsonResponse,
  forbiddenAdminResponse,
  inviteSummarySchema,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'

const getInviteByTokenRoute = createRoute({
  operationId: 'getInviteByToken',
  method: 'get',
  path: '/{token}',
  description: 'Verify and inspect an invite token.',
  summary: 'Get invite by token',
  tags: ['Invites'],
  request: {
    params: z.object({ token: pathParams.inviteToken }),
  },
  responses: {
    200: {
      description: 'Invite status and invited email.',
      content: {
        'application/json': {
          schema: z.object({
            email: z.string(),
            expired: z.boolean(),
          }),
        },
      },
    },
    404: errorJsonResponse('Invite not found or expired.'),
  },
})

const acceptInviteRoute = createRoute({
  operationId: 'acceptInvite',
  method: 'post',
  path: '/{token}/accept',
  description: 'Accept an invite token and register a new user account.',
  summary: 'Accept invite',
  tags: ['Invites'],
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ token: pathParams.inviteToken }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zAcceptInviteSchema.omit({ token: true }),
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The newly registered user.',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string(),
            name: z.string(),
            email: z.string(),
          }),
        },
      },
    },
    400: errorJsonResponse('User already exists or invalid input.'),
    404: errorJsonResponse('Invite not found or expired.'),
  },
})

const listInvitesRoute = createRoute({
  operationId: 'listInvites',
  method: 'get',
  path: '/',
  description: 'Retrieve all pending user invites. Requires admin role.',
  summary: 'List invites',
  tags: ['Invites'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of pending invites.',
      content: {
        'application/json': {
          schema: z.object({
            invites: z.array(inviteSummarySchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const createInviteRoute = createRoute({
  operationId: 'createInvite',
  method: 'post',
  path: '/',
  description: 'Create and send an invite to a user email address. Requires admin role.',
  summary: 'Create invite',
  tags: ['Invites'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zCreateInviteSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created invite.',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string(),
            email: z.string(),
          }),
        },
      },
    },
    400: errorJsonResponse('User or invite already exists for this email.'),
    401: unauthorizedResponse,
    403: forbiddenAdminResponse,
  },
})

const resendInviteRoute = createRoute({
  operationId: 'resendInvite',
  method: 'post',
  path: '/{inviteId}/resend',
  description: 'Regenerate token and resend an invite email. Requires admin role.',
  summary: 'Resend invite',
  tags: ['Invites'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ inviteId: pathParams.inviteId }),
  },
  responses: {
    200: {
      description: 'Invite resent.',
      content: {
        'application/json': {
          schema: z.object({
            id: z.string(),
            email: z.string(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Invite not found.'),
  },
})

const revokeInviteRoute = createRoute({
  operationId: 'revokeInvite',
  method: 'delete',
  path: '/{inviteId}',
  description: 'Revoke a pending invite. Requires admin role.',
  summary: 'Revoke invite',
  tags: ['Invites'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ inviteId: pathParams.inviteId }),
  },
  responses: {
    200: {
      description: 'Invite revoked.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.boolean(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Invite not found.'),
  },
})

export const invitesRoute = $(
  createOpenApiSubApp()
    .openapi(getInviteByTokenRoute, async c => {
      const { token } = c.req.valid('param')
      const result = await invitesService.get(c.var.ctx, { token })
      return c.json(result, 200)
    })
    .openapi(acceptInviteRoute, async c => {
      const { token } = c.req.valid('param')
      const result = await invitesService.accept(c.var.ctx, {
        token,
        ...c.req.valid('json'),
      })
      return c.json(result, 201)
    })
    .use(adminAuthMiddleware),
)
  .openapi(listInvitesRoute, async c => {
    const result = await invitesService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createInviteRoute, async c => {
    const result = await invitesService.create(c.var.ctx, c.req.valid('json'))
    return c.json(result, 201)
  })
  .openapi(resendInviteRoute, async c => {
    const { inviteId } = c.req.valid('param')
    const result = await invitesService.resend(c.var.ctx, { inviteId })
    return c.json(result, 200)
  })
  .openapi(revokeInviteRoute, async c => {
    const { inviteId } = c.req.valid('param')
    const result = await invitesService.revoke(c.var.ctx, { inviteId })
    return c.json(result, 200)
  })
