import { createRoute, z } from '@hono/zod-openapi'
import { rulesService } from '@liteuni/litekeep-core'
import { zNewRuleEngineRuleSchema, zRuleEngineRuleSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, pathParams, ruleEngineRuleSchema, unauthorizedResponse } from '../openapi/schemas'

const listRulesRoute = createRoute({
  operationId: 'listRules',
  method: 'get',
  path: '/',
  description: 'Retrieve all automation rules for the authenticated user.',
  summary: 'List rules',
  tags: ['Rules'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'List of automation rules.',
      content: {
        'application/json': {
          schema: z.object({
            rules: z.array(ruleEngineRuleSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createRuleRoute = createRoute({
  operationId: 'createRule',
  method: 'post',
  path: '/',
  description: 'Create a new automation rule.',
  summary: 'Create rule',
  tags: ['Rules'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zNewRuleEngineRuleSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created rule.',
      content: {
        'application/json': {
          schema: ruleEngineRuleSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid rule definition.'),
    401: unauthorizedResponse,
  },
})

const updateRuleRoute = createRoute({
  operationId: 'updateRule',
  method: 'patch',
  path: '/{ruleId}',
  description: 'Update an existing automation rule.',
  summary: 'Update rule',
  tags: ['Rules'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ ruleId: pathParams.ruleId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zRuleEngineRuleSchema.omit({ id: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated rule.',
      content: {
        'application/json': {
          schema: ruleEngineRuleSchema,
        },
      },
    },
    400: errorJsonResponse('Invalid rule update.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Rule not found.'),
  },
})

const deleteRuleRoute = createRoute({
  operationId: 'deleteRule',
  method: 'delete',
  path: '/{ruleId}',
  description: 'Delete an automation rule.',
  summary: 'Delete rule',
  tags: ['Rules'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ ruleId: pathParams.ruleId }),
  },
  responses: {
    204: { description: 'Rule deleted.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Rule not found.'),
  },
})

export const rulesRoute = createAuthedOpenApiSubApp()
  .openapi(listRulesRoute, async c => {
    const result = await rulesService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createRuleRoute, async c => {
    const rule = await rulesService.create(c.var.ctx, c.req.valid('json'))
    return c.json(rule, 201)
  })
  .openapi(updateRuleRoute, async c => {
    const { ruleId } = c.req.valid('param')
    const rule = await rulesService.update(c.var.ctx, {
      ...c.req.valid('json'),
      id: ruleId,
    })
    return c.json(rule, 200)
  })
  .openapi(deleteRuleRoute, async c => {
    const { ruleId } = c.req.valid('param')
    await rulesService.delete(c.var.ctx, { id: ruleId })
    return c.body(null, 204)
  })
