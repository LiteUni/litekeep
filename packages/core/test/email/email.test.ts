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
      replyTo: 'reply@example.com',
      subject: 'Hello café',
      text: 'plain text',
      html: '<p>html</p>',
    })

    expect(mime).toContain('From: <sender@example.com>\r\n')
    expect(mime).toContain('To: <dest@example.com Bcc: evil@example.com>\r\n')
    expect(mime).toContain('Reply-To: <reply@example.com>\r\n')
    expect(mime).toContain('Subject: =?utf-8?B?')
    expect(mime).toContain('MIME-Version: 1.0\r\n')
    expect(mime).toContain('Content-Type: text/plain; charset=UTF-8\r\n')
    expect(mime).toContain('Content-Type: text/html; charset=UTF-8\r\n')
  })

  it('no-ops when neither EMAIL binding nor HTTP API is configured', async () => {
    const env = createTestEnv()
    expect(isEmailConfigured(env)).toBe(false)
    expect(await sendEmail(env, { to: 'a@example.com', subject: 's', text: 't', html: '<p>h</p>' })).toBe(false)
  })

  it('sends via Resend SDK when RESEND_API_KEY is configured without EMAIL_API_URL', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'email-1' }), { status: 200 }))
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
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer re_test')
  })

  it('throws on Resend API error responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid from', statusCode: 422 }), {
        status: 422,
      }),
    )
    const env = createTestEnv({
      EMAIL_FROM: 'bad@example.com',
      RESEND_API_KEY: 're_test',
    })

    await expect(
      sendEmail(env, { to: 'user@example.com', subject: 'Test', text: 'hello', html: '<p>hi</p>' }),
    ).rejects.toThrow('Resend API request failed (422): Invalid from')
  })

  it('sends via custom EMAIL_API_URL when configured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    const env = createTestEnv({
      EMAIL_FROM: 'noreply@example.com',
      EMAIL_API_URL: 'https://mail.example.com/send',
      RESEND_API_KEY: 'custom-token',
    })

    const sent = await sendEmail(env, {
      to: 'user@example.com',
      subject: 'Custom',
      text: 'hello',
      html: '<p>hello</p>',
    })
    expect(sent).toBe(true)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://mail.example.com/send')
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer custom-token')
  })
})
