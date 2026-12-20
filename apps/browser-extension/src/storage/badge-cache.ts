import * as z from 'zod/mini'

const badgeCacheStorageKey = 'litekeepBadgeCacheV1'
const maxCachedUrls = 500

const defaultBadgeCacheTtlMs = 24 * 60 * 60 * 1000

const badgeCacheEntrySchema = z.object({
  bookmarkId: z.nullable(z.string()),
  checkedAt: z.number(),
})

const badgeCacheMapSchema = z.record(z.string(), badgeCacheEntrySchema)

type BadgeCacheEntry = z.infer<typeof badgeCacheEntrySchema>

async function readBadgeCache(): Promise<Record<string, BadgeCacheEntry>> {
  const result = await chrome.storage.local.get(badgeCacheStorageKey)
  const parsed = badgeCacheMapSchema.safeParse(result[badgeCacheStorageKey])
  return parsed.success ? parsed.data : {}
}

async function writeBadgeCache(cache: Record<string, BadgeCacheEntry>): Promise<void> {
  const entries = Object.entries(cache)
  const bounded =
    entries.length > maxCachedUrls
      ? Object.fromEntries(entries.sort((a, b) => b[1].checkedAt - a[1].checkedAt).slice(0, maxCachedUrls))
      : cache
  await chrome.storage.local.set({ [badgeCacheStorageKey]: bounded })
}

/**
 * Looks up a cached URL bookmark status if still within TTL
 */
export async function getCachedBadgeStatus(
  url: string,
  ttlMs = defaultBadgeCacheTtlMs,
  now = Date.now(),
): Promise<boolean | null> {
  const cache = await readBadgeCache()
  const entry = cache[url]
  if (entry === undefined) {
    return null
  }
  if (now - entry.checkedAt > ttlMs) {
    return null
  }
  return entry.bookmarkId !== null
}

/**
 * Stores bookmark lookup state for a URL in chrome.storage.local
 */
export async function setCachedBadgeStatus(url: string, bookmarkId: string | null, now = Date.now()): Promise<void> {
  const cache = await readBadgeCache()
  cache[url] = { bookmarkId, checkedAt: now }
  await writeBadgeCache(cache)
}

/**
 * Invalidates the cached badge status for a single URL
 */
export async function clearCachedBadgeForUrl(url: string): Promise<void> {
  const cache = await readBadgeCache()
  if (url in cache) {
    delete cache[url]
    await writeBadgeCache(cache)
  }
}

/**
 * Removes all cached badge status entries
 */
export async function clearAllCachedBadges(): Promise<void> {
  await chrome.storage.local.remove(badgeCacheStorageKey)
}
