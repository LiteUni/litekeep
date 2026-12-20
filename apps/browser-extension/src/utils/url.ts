import { isAllowedBookmarkUrl } from '@liteuni/litekeep-shared/utils/url'

/**
 * Normalizes a user-supplied LiteKeep server URL and enforces http or https
 */
export function parseServerAddress(rawAddress: string): string {
  const trimmed = rawAddress.trim().replace(/\/+$/, '')
  if (trimmed === '') {
    throw new Error('Server address is required')
  }
  const hasExplicitScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)
  const withScheme = hasExplicitScheme ? trimmed : `https://${trimmed}`
  const parsed = new URL(withScheme)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server address must use http or https')
  }
  return parsed.toString().replace(/\/+$/, '')
}

const forbiddenHeaderKeys = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Parses and validates optional custom request headers JSON
 */
export function parseCustomHeadersJson(rawJson: string): Record<string, string> {
  const trimmed = rawJson.trim()
  if (trimmed === '' || trimmed === '{}') {
    return {}
  }
  const parsed: unknown = JSON.parse(trimmed)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Custom headers must be a JSON object of header names to string values')
  }
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (forbiddenHeaderKeys.has(key.toLowerCase())) {
      throw new Error(`Invalid header name: ${key}`)
    }
    if (typeof value !== 'string') {
      throw new TypeError(`Header "${key}" must have a string value`)
    }
    headers[key] = value
  }
  return headers
}

/**
 * Checks whether a browser tab URL is a saveable http or https resource
 */
export function isBookmarkableTabUrl(url: string | undefined): url is string {
  if (url === undefined || url === '') {
    return false
  }
  return isAllowedBookmarkUrl(url)
}

/**
 * Extracts a short hostname label from a URL for compact UI display
 */
export function extractUrlDomain(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/**
 * Opens a URL in a new browser tab, falling back to window.open in standalone contexts
 */
export function openExtensionTab(url: string): void {
  if (typeof chrome !== 'undefined' && chrome.tabs?.create !== undefined) {
    void chrome.tabs.create({ url })
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
