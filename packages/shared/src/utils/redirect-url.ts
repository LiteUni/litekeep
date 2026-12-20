const SAME_ORIGIN_BASE = 'http://redirect-check.invalid'

/** Validates a redirect URL to prevent open redirects by allowing only normalized same-origin relative paths */
export function validateRedirectUrl(url: string | null | undefined): string | undefined {
  if (url === null || url === undefined || url === '') {
    return undefined
  }

  // Browsers treat "\" as "/" and strip tabs/newlines, so resolve before checking origin and leading "//"
  if (url.startsWith('/')) {
    let resolved: URL
    try {
      resolved = new URL(url, SAME_ORIGIN_BASE)
    } catch {
      return undefined
    }
    if (resolved.origin !== SAME_ORIGIN_BASE) {
      return undefined
    }
    if (resolved.pathname.startsWith('//')) {
      return undefined
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`
  }

  return undefined
}
