import type { AuthedContext } from '../context/context'
import type { z } from 'zod'
import { randomUUID } from 'node:crypto'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { zSubmitProblemReportSchema } from '@liteuni/litekeep-shared/schemas/problem-reports'
import { createEmailTransporter, sendProblemReportEmail } from '../email/email'
import { internalError, preconditionFailed } from '../errors/app-error'
import { enforceRateLimit } from '../rate-limit/rate-limit'
import { parseInput } from './validation'

export const problemReportsService = {
  async submit(
    ctx: AuthedContext,
    rawInput: z.input<typeof zSubmitProblemReportSchema>,
  ): Promise<{ reportId: string }> {
    const input = parseInput(zSubmitProblemReportSchema, rawInput)
    await enforceRateLimit(ctx, {
      name: 'problemReports.submit',
      windowMs: 60 * 60 * 1000,
      maxRequests: 10,
    })

    if (!serverConfig.problemReports.enabled) {
      throw preconditionFailed('Problem reports are not enabled on this server')
    }

    const transporter = createEmailTransporter()
    if (!transporter) {
      throw preconditionFailed('SMTP is not configured on this server')
    }

    const reportId = randomUUID()

    try {
      await sendProblemReportEmail(transporter, {
        reportId,
        category: input.category,
        description: input.description,
        user: {
          id: ctx.user.id,
          name: ctx.user.name ?? null,
          email: ctx.user.email ?? null,
          role: ctx.user.role,
        },
        diagnostics: input.diagnostics,
        serverVersion: serverConfig.serverVersion,
      })
    } catch (e) {
      logger.error(`[problemReports] Failed to send report ${reportId}: ${e instanceof Error ? e.message : String(e)}`)
      throw internalError('Failed to send the problem report. Please try again later.', e)
    }

    return { reportId }
  },
}
