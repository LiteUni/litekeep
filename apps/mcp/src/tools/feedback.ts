import type { CallToolResult } from '@modelcontextprotocol/server'
import { PROBLEM_REPORT_CATEGORIES } from '@liteuni/litekeep-shared/schemas/problem-reports'
import { z } from 'zod'
import { litekeepClient, mcpVersion, registerTool } from '../shared.ts'
import { toMcpToolError } from '../utils.ts'

const submitFeedbackInputSchema = {
  category: z
    .enum(PROBLEM_REPORT_CATEGORIES)
    .describe(
      "The kind of problem: 'bug' (something isn't working), 'content' (a bookmark's content, crawling, tagging or summary is wrong), 'performance' (slow or unresponsive), 'account' (account or login issues) or 'other'.",
    ),
  description: z
    .string()
    .trim()
    .min(10)
    .max(5000)
    .describe(
      "What happened, in the user's words. Include what they were trying to do, what they expected and what happened instead, plus any relevant bookmark ids or error messages.",
    ),
}

export type SubmitFeedbackInput = z.infer<z.ZodObject<typeof submitFeedbackInputSchema>>

export async function submitFeedbackHandler({ category, description }: SubmitFeedbackInput): Promise<CallToolResult> {
  const res = await litekeepClient.POST('/problem-reports', {
    body: {
      category,
      description,
      diagnostics: {
        userAgent: `litekeep-mcp/${mcpVersion}`,
        clientTimestamp: new Date().toISOString(),
      },
    },
  })
  if (res.data === undefined) {
    return toMcpToolError(res.error)
  }
  return {
    content: [
      {
        type: 'text',
        text: `Feedback sent to the LiteKeep server administrator. Report reference: ${res.data.reportId}`,
      },
    ],
  }
}

registerTool(
  'submit-feedback',
  {
    description:
      "Report a problem or send feedback about LiteKeep to the administrator of this LiteKeep server. The report is emailed to them along with the user's account details. Only use this when the user explicitly asks to report a problem or send feedback, and confirm the content with them first.",
    inputSchema: z.object(submitFeedbackInputSchema),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  submitFeedbackHandler,
)
