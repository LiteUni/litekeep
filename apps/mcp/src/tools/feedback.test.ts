import type { CallToolResult } from '@modelcontextprotocol/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitFeedbackHandler } from './feedback.ts'

const { mockClient, mockTool, registeredTools } = vi.hoisted(() => {
  const registered: Array<[string, unknown, unknown]> = []
  return {
    mockClient: {
      POST: vi.fn(),
    },
    mockTool: vi.fn((name: string, config: unknown, handler: unknown) => {
      registered.push([name, config, handler])
    }),
    registeredTools: registered,
  }
})

vi.mock('../shared.ts', () => ({
  litekeepClient: mockClient,
  mcpVersion: '0.36.0',
  registerTool: mockTool,
}))

function textOf(result: CallToolResult): string {
  const first = result.content[0]
  if (first === undefined || first.type !== 'text') {
    throw new Error(`expected text content, got ${JSON.stringify(first)}`)
  }
  return first.text
}

describe('submit-feedback', () => {
  beforeEach(() => {
    mockClient.POST.mockReset()
  })

  it('registers the tool', () => {
    expect(registeredTools).toContainEqual(['submit-feedback', expect.anything(), submitFeedbackHandler])
  })

  it('submits the report and returns the reference id', async () => {
    mockClient.POST.mockResolvedValue({ data: { reportId: 'report_1' } })

    const result = await submitFeedbackHandler({
      category: 'bug',
      description: 'Saving a bookmark from the MCP server fails.',
    })

    expect(mockClient.POST).toHaveBeenCalledTimes(1)
    const [route, payload] = mockClient.POST.mock.calls[0] as [
      string,
      { body: { category: string; description: string; diagnostics: { userAgent: string; clientTimestamp: string } } },
    ]
    expect(route).toBe('/problem-reports')
    expect(payload.body.category).toBe('bug')
    expect(payload.body.description).toBe('Saving a bookmark from the MCP server fails.')
    expect(payload.body.diagnostics.userAgent).toMatch(/^litekeep-mcp\//)
    expect(payload.body.diagnostics.clientTimestamp.length).toBeGreaterThan(0)
    expect(result.isError).toBeUndefined()
    expect(textOf(result)).toContain('report_1')
  })

  it('surfaces server errors', async () => {
    mockClient.POST.mockResolvedValue({
      error: {
        code: 'PRECONDITION_FAILED',
        message: 'Problem reports are not enabled on this server',
      },
    })

    const result = await submitFeedbackHandler({
      category: 'other',
      description: "This server doesn't accept reports.",
    })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('not enabled')
  })
})
