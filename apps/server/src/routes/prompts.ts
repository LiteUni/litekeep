import { createRoute, z } from '@hono/zod-openapi'
import { promptsService } from '@liteuni/litekeep-core'
import { zNewPromptSchema, zUpdatePromptSchema } from '@liteuni/litekeep-shared/schemas/prompts'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, pathParams, promptSchema, unauthorizedResponse } from '../openapi/schemas'

const listPromptsRoute = createRoute({
  operationId: 'listPrompts',
  method: 'get',
  path: '/',
  description: 'Retrieve all custom AI prompts for the authenticated user.',
  summary: 'List custom prompts',
  tags: ['Prompts'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of custom prompts.',
      content: {
        'application/json': {
          schema: z.object({
            prompts: z.array(promptSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createPromptRoute = createRoute({
  operationId: 'createPrompt',
  method: 'post',
  path: '/',
  description: 'Create a new custom AI prompt.',
  summary: 'Create custom prompt',
  tags: ['Prompts'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zNewPromptSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created prompt.',
      content: {
        'application/json': {
          schema: promptSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid prompt request.'),
    401: unauthorizedResponse,
  },
})

const updatePromptRoute = createRoute({
  operationId: 'updatePrompt',
  method: 'patch',
  path: '/{promptId}',
  description: 'Update an existing custom AI prompt.',
  summary: 'Update custom prompt',
  tags: ['Prompts'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ promptId: pathParams.promptId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdatePromptSchema.omit({ promptId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated prompt.',
      content: {
        'application/json': {
          schema: promptSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid prompt update.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Prompt not found.'),
  },
})

const deletePromptRoute = createRoute({
  operationId: 'deletePrompt',
  method: 'delete',
  path: '/{promptId}',
  description: 'Delete a custom AI prompt.',
  summary: 'Delete custom prompt',
  tags: ['Prompts'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ promptId: pathParams.promptId }),
  },
  responses: {
    204: { description: 'Prompt deleted.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Prompt not found.'),
  },
})

export const promptsRoute = createAuthedOpenApiSubApp()
  .openapi(listPromptsRoute, async c => {
    const prompts = await promptsService.list(c.var.ctx)
    return c.json({ prompts }, 200)
  })
  .openapi(createPromptRoute, async c => {
    const prompt = await promptsService.create(c.var.ctx, c.req.valid('json'))
    return c.json(prompt, 201)
  })
  .openapi(updatePromptRoute, async c => {
    const { promptId } = c.req.valid('param')
    const prompt = await promptsService.update(c.var.ctx, {
      promptId,
      ...c.req.valid('json'),
    })
    return c.json(prompt, 200)
  })
  .openapi(deletePromptRoute, async c => {
    const { promptId } = c.req.valid('param')
    await promptsService.delete(c.var.ctx, { promptId })
    return c.body(null, 204)
  })
