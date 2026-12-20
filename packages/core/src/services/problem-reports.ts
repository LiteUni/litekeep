import type { AuthedContext } from '../context/context'
import type { z } from 'zod'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { zSubmitProblemReportSchema } from '@liteuni/litekeep-shared/schemas/problem-reports'
import { isEmailConfigured, sendProblemReportEmail } from '../email/email'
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

    const config = getServerConfig(ctx.env)
    if (!config.problemReports.enabled) {
      throw preconditionFailed('Problem reports are not enabled on this server')
    }

    if (!isEmailConfigured(ctx.env)) {
      throw preconditionFailed('Email is not configured on this server')
    }

    const reportId = globalThis.crypto.randomUUID()

    try {
      await sendProblemReportEmail(ctx.env, {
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
        serverVersion: config.serverVersion,
      })
    } catch (e) {
      logger.error(`[problemReports] Failed to send report ${reportId}: ${e instanceof Error ? e.message : String(e)}`)
      throw internalError('Failed to send the problem report. Please try again later.', e)
    }

    return { reportId }
  },
}
