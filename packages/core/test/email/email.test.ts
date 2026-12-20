import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildMimeMessage, isEmailConfigured, sendEmail } from '../../src/email/index'
import { createTestEnv } from '../test-utils'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('email module', () => {
  it('builds RFC 5322 multipart MIME messages and strips header newlines', () => {
    const mime = buildMimeMessage({
      from: 'sender@example.com',
      to: 'dest@example.com\r\nBcc: evil@example.com',
      subject: 'Hello café',
      text: 'plain text',
      html: '<p>html</p>',
    })

    expect(mime).toContain('From: sender@example.com\r\n')
    expect(mime).toContain('To: dest@example.com Bcc: evil@example.com\r\n')
    expect(mime).toContain('Subject: =?UTF-8?B?')
    expect(mime).toContain('MIME-Version: 1.0\r\n')
    expect(mime).toContain('Content-Type: text/plain; charset=UTF-8\r\n')
    expect(mime).toContain('Content-Type: text/html; charset=UTF-8\r\n')
  })

  it('no-ops when neither EMAIL binding nor HTTP API is configured', async () => {
    const env = createTestEnv()
    expect(isEmailConfigured(env)).toBe(false)
    expect(await sendEmail(env, { to: 'a@example.com', subject: 's', text: 't', html: '<p>h</p>' })).toBe(false)
  })

  it('sends via Resend-compatible HTTP fetch when configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    const env = createTestEnv({
      EMAIL_FROM: 'noreply@example.com',
      RESEND_API_KEY: 're_test',
    })
    expect(isEmailConfigured(env)).toBe(true)

    const sent = await sendEmail(env, {
      to: 'user@example.com',
      subject: 'Test',
      text: 'hello',
      html: '<p>hello</p>',
    })
    expect(sent).toBe(true)
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test')
  })
})
