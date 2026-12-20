/**
 * Converts a URL into an origin match pattern for runtime host permissions
 */
function toOriginPermissionPattern(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return `${parsed.origin}/*`
  } catch {
    return null
  }
}

/**
 * Checks whether the extension already holds optional host permission for the URL
 */
export async function hasContentScriptHostPermission(url: string): Promise<boolean> {
  const originPattern = toOriginPermissionPattern(url)
  if (originPattern === null) {
    return false
  }
  return chrome.permissions.contains({ origins: [originPattern] })
}

/**
 * Requests host permission synchronously inside a user gesture handler
 */
export async function requestContentScriptHostPermission(url: string): Promise<boolean> {
  const originPattern = toOriginPermissionPattern(url)
  if (originPattern === null) {
    return false
  }
  return chrome.permissions.request({ origins: [originPattern] })
}
