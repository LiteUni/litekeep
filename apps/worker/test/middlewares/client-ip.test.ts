import { describe, expect, it } from 'vitest'
import { buildTrustedProxies, getClientIp } from '../../src/middlewares/client-ip'

describe('getClientIp', () => {
  it('prefers cf-connecting-ip, then x-nf-client-connection-ip, then x-vercel-forwarded-for, then x-forwarded-for', () => {
    const trusted = buildTrustedProxies(['private'])

    expect(
      getClientIp(
        new Headers({
          'cf-connecting-ip': '203.0.113.10',
          'x-nf-client-connection-ip': '198.51.100.20',
          'x-vercel-forwarded-for': '192.0.2.30',
          'x-forwarded-for': '192.0.2.40',
        }),
        trusted,
      ),
    ).toBe('203.0.113.10')

    expect(
      getClientIp(
        new Headers({
          'x-nf-client-connection-ip': '198.51.100.20',
          'x-vercel-forwarded-for': '192.0.2.30',
          'x-forwarded-for': '192.0.2.40',
        }),
        trusted,
      ),
    ).toBe('198.51.100.20')

    expect(
      getClientIp(
        new Headers({
          'x-vercel-forwarded-for': '192.0.2.30, 10.0.0.1',
          'x-forwarded-for': '192.0.2.40',
        }),
        trusted,
      ),
    ).toBe('192.0.2.30')

    expect(
      getClientIp(
        new Headers({
          'x-forwarded-for': '192.0.2.5, 192.0.2.40, 10.0.0.2',
        }),
        trusted,
      ),
    ).toBe('192.0.2.40')
  })
})
