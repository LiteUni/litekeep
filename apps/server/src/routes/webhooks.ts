import { createRoute, z } from '@hono/zod-openapi'
import { webhooksService } from '@liteuni/litekeep-core'
import { zNewWebhookSchema, zUpdateWebhookSchema } from '@liteuni/litekeep-shared/schemas/webhooks'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, pathParams, unauthorizedResponse, webhookSchema } from '../openapi/schemas'

const listWebhooksRoute = createRoute({
  operationId: 'listWebhooks',
  method: 'get',
  path: '/',
  description: 'Retrieve all configured webhooks for the authenticated user.',
  summary: 'List webhooks',
  tags: ['Webhooks'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of webhooks.',
      content: {
        'application/json': {
          schema: z.object({
            webhooks: z.array(webhookSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createWebhookRoute = createRoute({
  operationId: 'createWebhook',
  method: 'post',
  path: '/',
  description: 'Create a new webhook endpoint.',
  summary: 'Create webhook',
  tags: ['Webhooks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zNewWebhookSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created webhook.',
      content: {
        'application/json': {
          schema: webhookSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid request or webhook limit reached.'),
    401: unauthorizedResponse,
  },
})

const updateWebhookRoute = createRoute({
  operationId: 'updateWebhook',
  method: 'patch',
  path: '/{webhookId}',
  description: 'Update an existing webhook configuration.',
  summary: 'Update webhook',
  tags: ['Webhooks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ webhookId: pathParams.webhookId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateWebhookSchema.omit({ webhookId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated webhook.',
      content: {
        'application/json': {
          schema: webhookSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid webhook update.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Webhook not found.'),
  },
})

const deleteWebhookRoute = createRoute({
  operationId: 'deleteWebhook',
  method: 'delete',
  path: '/{webhookId}',
  description: 'Delete a webhook.',
  summary: 'Delete webhook',
  tags: ['Webhooks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ webhookId: pathParams.webhookId }),
  },
  responses: {
    204: { description: 'Webhook deleted.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Webhook not found.'),
  },
})

export const webhooksRoute = createAuthedOpenApiSubApp()
  .openapi(listWebhooksRoute, async c => {
    const result = await webhooksService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createWebhookRoute, async c => {
    const webhook = await webhooksService.create(c.var.ctx, c.req.valid('json'))
    return c.json(webhook, 201)
  })
  .openapi(updateWebhookRoute, async c => {
    const { webhookId } = c.req.valid('param')
    const webhook = await webhooksService.update(c.var.ctx, {
      webhookId,
      ...c.req.valid('json'),
    })
    return c.json(webhook, 200)
  })
  .openapi(deleteWebhookRoute, async c => {
    const { webhookId } = c.req.valid('param')
    await webhooksService.delete(c.var.ctx, { webhookId })
    return c.body(null, 204)
  })
