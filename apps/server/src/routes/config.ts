import { createRoute, z } from '@hono/zod-openapi'
import { clientConfig } from '@liteuni/litekeep-shared/config'
import { zClientConfigSchema } from '@liteuni/litekeep-shared/schemas/config'
import { getOAuthProviders } from '../auth/better-auth'
import { createOpenApiSubApp } from '../openapi/hono'

const getClientConfigRoute = createRoute({
  operationId: 'getClientConfig',
  method: 'get',
  path: '/',
  description: 'Retrieve public client configuration for the LiteKeep server.',
  summary: 'Get client config',
  tags: ['Config'],
  responses: {
    200: {
      description: 'Public client configuration.',
      content: {
        'application/json': {
          schema: zClientConfigSchema.extend({
            oauthProviders: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
              }),
            ),
          }),
        },
      },
    },
  },
})

export const configRoute = createOpenApiSubApp().openapi(getClientConfigRoute, c => {
  return c.json(
    {
      ...clientConfig,
      oauthProviders: getOAuthProviders(),
    },
    200,
  )
})
