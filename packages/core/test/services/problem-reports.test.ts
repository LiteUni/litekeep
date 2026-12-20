import type { CustomTestContext } from '../test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProblemReportEmail, sendProblemReportEmail } from '../../src/email/email'
import { problemReportsService } from '../../src/services/index'
import { buildTestContext, createTestEnv, createTestUser, defaultBeforeEach } from '../test-utils'

vi.mock('../../src/email/email', async original => {
  const mod = await original<typeof import('../../src/email/email')>()
  return {
    ...mod,
    sendProblemReportEmail: vi.fn().mockResolvedValue(true),
  }
})

const emailEnv = {
  EMAIL_FROM: 'litekeep@example.com',
  RESEND_API_KEY: 're_test_key',
  PROBLEM_REPORTS_EMAIL: 'support@example.com',
}

beforeEach<CustomTestContext>(defaultBeforeEach(false))

describe('problem Reports Service', () => {
  beforeEach(() => {
    vi.mocked(sendProblemReportEmail).mockClear()
  })

  it<CustomTestContext>('sends a report with server and client diagnostics', async ({ db }) => {
    const env = createTestEnv(emailEnv)
    const user = await createTestUser(
      db,
      {
        name: 'Reporter',
        email: 'reporter@test.com',
        password: 'pass1234',
      },
      env,
    )
    const ctx = buildTestContext(db, user, { type: 'session' }, null, env)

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
    const env = createTestEnv({ EMAIL_FROM: 'litekeep@example.com', RESEND_API_KEY: 're_test_key' })
    const user = await createTestUser(
      db,
      {
        name: 'Reporter',
        email: 'reporter@test.com',
        password: 'pass1234',
      },
      env,
    )
    const ctx = buildTestContext(db, user, { type: 'session' }, null, env)

    await expect(
      problemReportsService.submit(ctx, {
        category: 'other',
        description: 'This should not be sent at all.',
      }),
    ).rejects.toThrow(/not enabled/)
    expect(sendProblemReportEmail).not.toHaveBeenCalled()
  })

  it<CustomTestContext>('accepts API keys regardless of their scopes', async ({ db }) => {
    const env = createTestEnv(emailEnv)
    const user = await createTestUser(
      db,
      {
        name: 'Reporter',
        email: 'reporter@test.com',
        password: 'pass1234',
      },
      env,
    )
    const ctx = buildTestContext(
      db,
      user,
      {
        type: 'apiKey',
        keyId: 'key',
        scopes: ['bookmarks:read'],
      },
      null,
      env,
    )

    const res = await problemReportsService.submit(ctx, {
      category: 'bug',
      description: 'Sent from the MCP server using an API key.',
    })

    expect(res.reportId).toBeDefined()
    expect(sendProblemReportEmail).toHaveBeenCalledOnce()
  })

  it<CustomTestContext>('rejects too short descriptions', async ({ db }) => {
    const env = createTestEnv(emailEnv)
    const user = await createTestUser(
      db,
      {
        name: 'Reporter',
        email: 'reporter@test.com',
        password: 'pass1234',
      },
      env,
    )
    const ctx = buildTestContext(db, user, { type: 'session' }, null, env)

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
