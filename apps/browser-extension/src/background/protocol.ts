import * as z from 'zod/mini'

export const runtimeMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('BOOKMARK_REFRESH_BADGE'),
    url: z.string(),
    bookmarked: z.optional(z.boolean()),
  }),
])

type RuntimeMessage = z.infer<typeof runtimeMessageSchema>

/**
 * Notifies the background service worker to update or clear the cached badge for a URL
 */
export async function notifyBadgeRefresh(url: string, bookmarked?: boolean): Promise<void> {
  if (typeof chrome === 'undefined' || chrome.runtime?.sendMessage === undefined) {
    return
  }
  try {
    await chrome.runtime.sendMessage({
      type: 'BOOKMARK_REFRESH_BADGE',
      url,
      bookmarked,
    } satisfies RuntimeMessage)
  } catch {
    // Ignore when service worker is reloading or unavailable in tests
  }
}
