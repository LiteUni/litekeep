import { createRoute, z } from '@hono/zod-openapi'
import { buildClientConfig, getServerConfig } from '@liteuni/litekeep-shared/config'
import { zClientConfigSchema } from '@liteuni/litekeep-shared/schemas/config'
import { getOAuthProviders } from '../auth/better-auth'
import { createOpenApiSubApp } from '../openapi/hono'
import { conditionalEtagMiddleware } from '../utils/http-cache'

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

const configSubApp = createOpenApiSubApp()
configSubApp.use('/', conditionalEtagMiddleware({ cacheControl: 'public, max-age=60, stale-while-revalidate=300' }))

export const configRoute = configSubApp.openapi(getClientConfigRoute, c => {
  return c.json(
    {
      ...buildClientConfig(getServerConfig(c.env)),
      oauthProviders: getOAuthProviders(c.env),
    },
    200,
  )
})
