import { createRoute, z } from '@hono/zod-openapi'
import { problemReportsService } from '@liteuni/litekeep-core'
import { zSubmitProblemReportSchema } from '@liteuni/litekeep-shared/schemas/problem-reports'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, unauthorizedResponse } from '../openapi/schemas'

const submitProblemReportRoute = createRoute({
  operationId: 'submitProblemReport',
  method: 'post',
  path: '/',
  description:
    'Report a problem or send feedback to the administrator of this LiteKeep server. ' +
    "The report is emailed to the administrator along with the reporter's account details " +
    'and a report ID that is also logged server-side. Requires problem reports to be enabled on the server.',
  summary: 'Submit a problem report',
  tags: ['Problem Reports'],
  security: bearerSecurity,
  request: {
    body: {
      description: 'The problem report to submit.',
      required: true,
      content: {
        'application/json': {
          schema: zSubmitProblemReportSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The report was sent to the server administrator.',
      content: {
        'application/json': {
          schema: z.object({
            reportId: z.string().describe('A reference ID for the report, also logged server-side.'),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    412: errorJsonResponse('Problem reports are not enabled on this server.'),
  },
})

export const problemReportsRoute = createAuthedOpenApiSubApp().openapi(submitProblemReportRoute, async c => {
  const result = await problemReportsService.submit(c.var.ctx, c.req.valid('json'))
  return c.json(result, 201)
})
