import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearAllCachedBadges,
  clearCachedBadgeForUrl,
  getCachedBadgeStatus,
  setCachedBadgeStatus,
} from '@/storage/badge-cache'
import { clearCredentials, defaultSettings, loadSettings, saveSettings } from '@/storage/settings'
import { isBookmarkableTabUrl, parseCustomHeadersJson, parseServerAddress } from '@/utils/url'
import { setupChromeMock } from './helpers/chrome-mock'

describe('url validation helpers', () => {
  it('normalizes valid server URLs and rejects invalid ones', () => {
    expect(parseServerAddress('https://notes.example.com///')).toBe('https://notes.example.com')
    expect(parseServerAddress('http://localhost:3000/')).toBe('http://localhost:3000')
    expect(parseServerAddress('litekeep.internal:8080')).toBe('https://litekeep.internal:8080')
    expect(() => parseServerAddress('   ')).toThrow('Server address is required')
    expect(() => parseServerAddress('ftp://files.example.com')).toThrow('Server address must use http or https')
  })

  it('validates custom headers JSON and rejects unsafe keys or types', () => {
    expect(parseCustomHeadersJson('')).toEqual({})
    expect(parseCustomHeadersJson('{"X-Tenant":"abc"}')).toEqual({ 'X-Tenant': 'abc' })
    expect(() => parseCustomHeadersJson('["invalid"]')).toThrow('JSON object')
    expect(() => parseCustomHeadersJson('{"X-Num": 42}')).toThrow(TypeError)
    expect(() => parseCustomHeadersJson('{"__proto__":"evil"}')).toThrow('Invalid header name')
  })

  it('distinguishes http/https URLs from internal browser pages', () => {
    expect(isBookmarkableTabUrl('https://litekeep.app/docs')).toBe(true)
    expect(isBookmarkableTabUrl('http://127.0.0.1:3000')).toBe(true)
    expect(isBookmarkableTabUrl('chrome://settings')).toBe(false)
    expect(isBookmarkableTabUrl(undefined)).toBe(false)
  })
})

describe('settings and badge cache storage', () => {
  let controller: ReturnType<typeof setupChromeMock>

  beforeEach(() => {
    controller = setupChromeMock()
  })

  it('falls back gracefully on partial or malformed stored settings and clears only credentials on sign out', async () => {
    controller.syncStore.address = 'https://litekeep.example.com'
    controller.syncStore.theme = 'invalid-theme'
    controller.syncStore.enableBadge = 'not-a-bool'
    controller.syncStore.apiKey = 'ak1_secret'
    controller.syncStore.apiKeyId = 'key_1'

    const loaded = await loadSettings()
    expect(loaded).toEqual({
      ...defaultSettings,
      address: 'https://litekeep.example.com',
      apiKey: 'ak1_secret',
      apiKeyId: 'key_1',
    })

    const saved = await saveSettings({ theme: 'dark', enableSingleFile: true })
    expect(saved.theme).toBe('dark')
    expect(saved.enableSingleFile).toBe(true)

    const afterSignOut = await clearCredentials()
    expect(afterSignOut.address).toBe('https://litekeep.example.com')
    expect(afterSignOut.apiKey).toBe('')
    expect(afterSignOut.apiKeyId).toBe('')
  })

  it('caches bookmark badge lookups with TTL expiry and selective invalidation', async () => {
    await setCachedBadgeStatus('https://a.example', 'bm_1', 1000)
    await setCachedBadgeStatus('https://b.example', null, 1000)

    expect(await getCachedBadgeStatus('https://a.example', 5000, 2000)).toBe(true)
    expect(await getCachedBadgeStatus('https://b.example', 5000, 2000)).toBe(false)
    expect(await getCachedBadgeStatus('https://a.example', 5000, 7000)).toBeNull()

    await clearCachedBadgeForUrl('https://a.example')
    expect(await getCachedBadgeStatus('https://a.example', 5000, 1500)).toBeNull()
    expect(await getCachedBadgeStatus('https://b.example', 5000, 1500)).toBe(false)

    await clearAllCachedBadges()
    expect(await getCachedBadgeStatus('https://b.example', 5000, 1500)).toBeNull()
  })
})
