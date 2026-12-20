import { describe, expect, it, vi } from 'vitest'
import { buildTrustedProxies, getClientIp } from '../../src/middlewares/client-ip'

function ipFor(headers: Record<string, string>, trusted: string[] = ['none']) {
  return getClientIp(new Headers(headers), buildTrustedProxies(trusted))
}

describe('getClientIp', () => {
  it('returns null without X-Forwarded-For or remote address', () => {
    expect(ipFor({})).toBeNull()
  })

  it('falls back to remoteAddress when X-Forwarded-For is absent', () => {
    expect(getClientIp(new Headers(), buildTrustedProxies(['none']), '::ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('uses the connecting address when there is a single X-Forwarded-For entry', () => {
    expect(ipFor({ 'x-forwarded-for': '203.0.113.7' })).toBe('203.0.113.7')
  })

  it('ignores values a client puts in front of the proxy entry', () => {
    expect(ipFor({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7' })).toBe('203.0.113.7')
  })

  it('skips every trusted proxy in a chain', () => {
    expect(ipFor({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7, 127.0.0.1, 172.18.0.5' }, ['private'])).toBe('203.0.113.7')
  })

  it('only skips addresses configured as trusted', () => {
    const xff = { 'x-forwarded-for': '1.2.3.4, 203.0.113.7, 198.51.100.9' }
    expect(ipFor(xff)).toBe('198.51.100.9')
    expect(ipFor(xff, ['private'])).toBe('198.51.100.9')
    expect(ipFor(xff, ['private', '198.51.100.0/24'])).toBe('203.0.113.7')
    expect(ipFor(xff, ['198.51.100.9'])).toBe('203.0.113.7')
  })

  it('falls back to the right-most address when every entry is trusted', () => {
    expect(ipFor({ 'x-forwarded-for': '10.9.8.7, 192.168.1.10' }, ['private'])).toBe('192.168.1.10')
  })

  it('never reads other client-IP headers', () => {
    expect(
      ipFor({
        'x-forwarded-for': '203.0.113.7',
        'x-client-ip': '1.2.3.4',
        'x-real-ip': '1.2.3.4',
        'cf-connecting-ip': '1.2.3.4',
        'true-client-ip': '1.2.3.4',
      }),
    ).toBe('203.0.113.7')
  })

  it('handles IPv6, ports and IPv4-mapped addresses', () => {
    expect(ipFor({ 'x-forwarded-for': '2001:db8::1, fd00::2' }, ['private'])).toBe('2001:db8::1')
    expect(ipFor({ 'x-forwarded-for': '[2001:db8::1]:443' })).toBe('2001:db8::1')
    expect(ipFor({ 'x-forwarded-for': '203.0.113.7:51234' })).toBe('203.0.113.7')
    expect(ipFor({ 'x-forwarded-for': '::ffff:203.0.113.7' })).toBe('203.0.113.7')
    expect(ipFor({ 'x-forwarded-for': '203.0.113.7, ::ffff:172.18.0.5' }, ['private'])).toBe('203.0.113.7')
  })

  it('stops at entries it cannot parse', () => {
    expect(ipFor({ 'x-forwarded-for': '1.2.3.4, unknown, 172.18.0.5' }, ['private'])).toBe('172.18.0.5')
    expect(ipFor({ 'x-forwarded-for': 'unknown, 10.0.0.1, 172.18.0.5' }, ['private'])).toBe('172.18.0.5')
    expect(ipFor({ 'x-forwarded-for': 'garbage' })).toBeNull()
  })
})

describe('trusted proxies config', () => {
  async function loadTrustedProxies(value?: string) {
    vi.resetModules()
    if (value !== undefined) {
      vi.stubEnv('TRUSTED_PROXIES', value)
    }
    try {
      return (await import('@liteuni/litekeep-shared/config')).default.trustedProxies
    } finally {
      vi.unstubAllEnvs()
    }
  }

  it('defaults to trusting no proxies', async () => {
    expect(await loadTrustedProxies()).toEqual(['none'])
  })

  it('accepts IPs, CIDR ranges and keywords', async () => {
    expect(await loadTrustedProxies(' private, 203.0.113.7 ,2001:db8::/32,none')).toEqual([
      'private',
      '203.0.113.7',
      '2001:db8::/32',
      'none',
    ])
  })

  it.each(['proxy.local', '10.0.0.0/33', '10.0.0.1:80'])('rejects %s at startup', async value => {
    await expect(loadTrustedProxies(value)).rejects.toThrow(/TRUSTED_PROXIES/)
  })
})
