import { $, createRoute, z } from '@hono/zod-openapi'
import { apiKeysService, zCreateApiKeyInputSchema, zExchangeApiKeyInputSchema } from '@liteuni/litekeep-core'
import { authMiddleware } from '../middlewares/auth'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createOpenApiSubApp } from '../openapi/hono'
import {
  apiKeySummarySchema,
  createdApiKeySchema,
  errorJsonResponse,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'

function withKeyStartSummary<T extends { keyId: string }>(item: T) {
  return { ...item, keyStart: item.keyId }
}

function withKeyStartCreated<T extends { key: string }>(item: T) {
  const keyId = item.key.split('_')[1] ?? ''
  return { ...item, keyId, keyStart: keyId }
}

const exchangeApiKeyRoute = createRoute({
  operationId: 'exchangeApiKey',
  method: 'post',
  path: '/exchange',
  description: 'Exchange user email and password credentials for a new API key.',
  summary: 'Exchange credentials for API key',
  tags: ['API Keys'],
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zExchangeApiKeyInputSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The newly created API key.',
      content: {
        'application/json': {
          schema: createdApiKeySchema,
        },
      },
    },
    400: errorJsonResponse('Invalid request or duplicate API key name.'),
    401: unauthorizedResponse,
    403: errorJsonResponse('Password authentication disabled or email verification required.'),
  },
})

const validateApiKeyRoute = createRoute({
  operationId: 'validateApiKey',
  method: 'post',
  path: '/validate',
  description: 'Verify whether an API key is valid.',
  summary: 'Validate API key',
  tags: ['API Keys'],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({ apiKey: z.string() }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'API key is valid.',
      content: {
        'application/json': {
          schema: z.object({
            success: z.boolean(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const listApiKeysRoute = createRoute({
  operationId: 'listApiKeys',
  method: 'get',
  path: '/',
  description: 'Retrieve all API keys for the authenticated user.',
  summary: 'List API keys',
  tags: ['API Keys'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of API keys.',
      content: {
        'application/json': {
          schema: z.object({
            keys: z.array(apiKeySummarySchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createApiKeyRoute = createRoute({
  operationId: 'createApiKey',
  method: 'post',
  path: '/',
  description: 'Create a new API key for the authenticated user.',
  summary: 'Create API key',
  tags: ['API Keys'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zCreateApiKeyInputSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created API key with plaintext secret.',
      content: {
        'application/json': {
          schema: createdApiKeySchema,
        },
      },
    },
    400: errorJsonResponse('Invalid request or duplicate API key name.'),
    401: unauthorizedResponse,
  },
})

const regenerateApiKeyRoute = createRoute({
  operationId: 'regenerateApiKey',
  method: 'post',
  path: '/{id}/regenerate',
  description: 'Regenerate the secret for an existing API key.',
  summary: 'Regenerate API key',
  tags: ['API Keys'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ id: pathParams.apiKeyId }),
  },
  responses: {
    200: {
      description: 'The regenerated API key with new plaintext secret.',
      content: {
        'application/json': {
          schema: createdApiKeySchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('API key not found.'),
  },
})

const revokeApiKeyRoute = createRoute({
  operationId: 'revokeApiKey',
  method: 'delete',
  path: '/{id}',
  description: 'Revoke and delete an API key.',
  summary: 'Revoke API key',
  tags: ['API Keys'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ id: pathParams.apiKeyId }),
  },
  responses: {
    204: { description: 'API key revoked.' },
    401: unauthorizedResponse,
    403: errorJsonResponse('Forbidden.'),
    404: errorJsonResponse('API key not found.'),
  },
})

export const apiKeysRoute = $(
  createOpenApiSubApp()
    .openapi(exchangeApiKeyRoute, async c => {
      const created = await apiKeysService.exchange(c.var.ctx, c.req.valid('json'))
      return c.json(withKeyStartCreated(created), 201)
    })
    .openapi(validateApiKeyRoute, async c => {
      const result = await apiKeysService.validate(c.var.ctx, c.req.valid('json'))
      return c.json(result, 200)
    })
    .use(authMiddleware),
)
  .openapi(listApiKeysRoute, async c => {
    const result = await apiKeysService.list(c.var.ctx)
    return c.json({ keys: result.keys.map(withKeyStartSummary) }, 200)
  })
  .openapi(createApiKeyRoute, async c => {
    const created = await apiKeysService.create(c.var.ctx, c.req.valid('json'))
    return c.json(withKeyStartCreated(created), 201)
  })
  .openapi(regenerateApiKeyRoute, async c => {
    const { id } = c.req.valid('param')
    const regenerated = await apiKeysService.regenerate(c.var.ctx, { id })
    return c.json(withKeyStartCreated(regenerated), 200)
  })
  .openapi(revokeApiKeyRoute, async c => {
    const { id } = c.req.valid('param')
    await apiKeysService.revoke(c.var.ctx, { id })
    return c.body(null, 204)
  })
