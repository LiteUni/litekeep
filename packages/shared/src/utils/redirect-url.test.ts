import { describe, expect, it } from 'vitest'
import { validateRedirectUrl } from './redirect-url'

describe('validateRedirectUrl', () => {
  it('returns undefined for null, undefined, or empty string', () => {
    expect(validateRedirectUrl(null)).toBeUndefined()
    expect(validateRedirectUrl(undefined)).toBeUndefined()
    expect(validateRedirectUrl('')).toBeUndefined()
  })

  it("allows relative paths starting with '/'", () => {
    expect(validateRedirectUrl('/')).toBe('/')
    expect(validateRedirectUrl('/dashboard')).toBe('/dashboard')
    expect(validateRedirectUrl('/settings/profile')).toBe('/settings/profile')
    expect(validateRedirectUrl('/path?query=value')).toBe('/path?query=value')
    expect(validateRedirectUrl('/path#hash')).toBe('/path#hash')
  })

  it('rejects protocol-relative URLs and browser-normalized equivalents', () => {
    expect(validateRedirectUrl('//evil.com')).toBeUndefined()
    expect(validateRedirectUrl('//evil.com/path')).toBeUndefined()
    expect(validateRedirectUrl('/\\evil.com')).toBeUndefined()
    expect(validateRedirectUrl('/\\/evil.com')).toBeUndefined()
    expect(validateRedirectUrl('/\t/evil.com')).toBeUndefined()
    expect(validateRedirectUrl('/a/..//evil.com')).toBeUndefined()
    expect(validateRedirectUrl('//REDIRECT-CHECK.INVALID:80//evil.com')).toBeUndefined()
  })

  it('keeps percent-encoded slashes and normalizes same-origin paths', () => {
    expect(validateRedirectUrl('/%2F/evil.com')).toBe('/%2F/evil.com')
    expect(validateRedirectUrl('/\\redirect-check.invalid/dashboard')).toBe('/dashboard')
    expect(validateRedirectUrl('/a/../dashboard')).toBe('/dashboard')
  })

  it('rejects non-relative schemes and bare paths', () => {
    expect(validateRedirectUrl('http://example.com')).toBeUndefined()
    expect(validateRedirectUrl('https://evil.com/phishing')).toBeUndefined()
    expect(validateRedirectUrl('javascript:alert(1)')).toBeUndefined()
    expect(validateRedirectUrl('data:text/html,<script>1</script>')).toBeUndefined()
    expect(validateRedirectUrl('dashboard')).toBeUndefined()
  })
})
