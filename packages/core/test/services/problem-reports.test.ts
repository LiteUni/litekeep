import type { CustomTestContext } from '../test-utils'
import serverConfig from '@liteuni/litekeep-shared/config'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProblemReportEmail, sendProblemReportEmail } from '../../src/email/email'
import { problemReportsService } from '../../src/services/index'
import { buildTestContext, createTestUser, defaultBeforeEach } from '../test-utils'

vi.mock('@liteuni/litekeep-shared/config', async original => {
  const mod = await original<typeof import('@liteuni/litekeep-shared/config')>()
  return {
    ...mod,
    default: {
      ...mod.default,
      email: {
        smtp: {
          host: 'test-smtp.example.com',
          port: 587,
          secure: false,
          from: 'litekeep@example.com',
        },
      },
      problemReports: {
        enabled: true,
        email: 'support@example.com',
      },
    },
  }
})

vi.mock('../../src/email/email', async original => {
  const mod = await original<typeof import('../../src/email/email')>()
  return {
    ...mod,
    sendProblemReportEmail: vi.fn().mockResolvedValue(undefined),
  }
})

beforeEach<CustomTestContext>(defaultBeforeEach(false))

describe('problem Reports Service', () => {
  beforeEach(() => {
    vi.mocked(sendProblemReportEmail).mockClear()
    ;(serverConfig.problemReports as { enabled: boolean; email?: string }).enabled = true
  })

  it<CustomTestContext>('sends a report with server and client diagnostics', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Reporter',
      email: 'reporter@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user, { type: 'session' })

    const res = await problemReportsService.submit(ctx, {
      category: 'bug',
      description: 'Clicking save does nothing on the bookmark page.',
      diagnostics: {
        pageUrl: 'https://litekeep.test/dashboard/bookmarks',
        userAgent: 'Mozilla/5.0',
        recentErrors: [
          {
            message: 'TypeError: x is undefined',
            timestamp: new Date().toISOString(),
          },
        ],
      },
    })

    expect(res.reportId).toBeDefined()
    expect(sendProblemReportEmail).toHaveBeenCalledOnce()
    const report = vi.mocked(sendProblemReportEmail).mock.calls[0][1]
    expect(report.reportId).toBe(res.reportId)
    expect(report.user).toMatchObject({
      id: user.id,
      email: 'reporter@test.com',
    })
    expect(report.diagnostics?.recentErrors).toHaveLength(1)
  })

  it<CustomTestContext>('rejects when problem reports are disabled', async ({ db }) => {
    ;(serverConfig.problemReports as { enabled: boolean; email?: string }).enabled = false
    const user = await createTestUser(db, {
      name: 'Reporter',
      email: 'reporter@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user, { type: 'session' })

    await expect(
      problemReportsService.submit(ctx, {
        category: 'other',
        description: 'This should not be sent at all.',
      }),
    ).rejects.toThrow(/not enabled/)
    expect(sendProblemReportEmail).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('accepts API keys regardless of their scopes', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Reporter',
      email: 'reporter@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user, {
      type: 'apiKey',
      keyId: 'key',
      scopes: ['bookmarks:read'],
    })

    const res = await problemReportsService.submit(ctx, {
      category: 'bug',
      description: 'Sent from the MCP server using an API key.',
    })

    expect(res.reportId).toBeDefined()
    expect(sendProblemReportEmail).toHaveBeenCalledOnce()
  })

  it<CustomTestContext>('rejects too short descriptions', async ({ db }) => {
    const user = await createTestUser(db, {
      name: 'Reporter',
      email: 'reporter@test.com',
      password: 'pass1234',
    })
    const ctx = buildTestContext(db, user, { type: 'session' })

    await expect(
      problemReportsService.submit(ctx, {
        category: 'bug',
        description: 'short',
      }),
    ).rejects.toThrow()
  })
})

describe('buildProblemReportEmail', () => {
  it('escapes user content in the html body', () => {
    const { subject, html, text } = buildProblemReportEmail({
      reportId: 'r1',
      category: 'bug',
      description: '<script>alert(1)</script>\nsecond line',
      user: { id: 'u1', name: 'Reporter', email: 'a@b.com', role: 'user' },
      diagnostics: {
        recentErrors: [{ message: '<img src=x>', timestamp: 't' }],
      },
    })
    expect(subject).toBe("[LiteKeep problem report] Something isn't working: <script>alert(1)</script>")
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x>')
    expect(text).toContain('second line')
  })
})
