import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupChromeMock } from './helpers/chrome-mock'

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('mv3 background service worker', () => {
  let controller: ReturnType<typeof setupChromeMock>

  beforeEach(async () => {
    vi.resetModules()
    controller = setupChromeMock()
    controller.syncStore.address = 'https://litekeep.example.com'
    controller.syncStore.apiKey = 'ak1_token'
    controller.syncStore.enableBadge = true
    await import('@/background/background')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers context menus on extension install', async () => {
    controller.triggerInstalled()
    await flushMicrotasks()

    expect(controller.spies.contextMenusRemoveAll).toHaveBeenCalledTimes(1)
    expect(controller.spies.contextMenusCreate).toHaveBeenCalledTimes(5)
  })

  it('opens popup synchronously on add-link command and falls back to background save when rejected', async () => {
    controller.triggerCommand('add-link')
    expect(controller.spies.openPopup).toHaveBeenCalledTimes(1)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'bm_cmd',
          createdAt: '2026-12-20T00:00:00.000Z',
          modifiedAt: null,
          title: 'Example Article',
          archived: false,
          favourited: false,
          taggingStatus: null,
          summarizationStatus: null,
          note: null,
          summary: null,
          source: 'extension',
          userId: 'user_1',
          tags: [],
          assets: [],
          content: { type: 'link', url: 'https://example.com/article', crawledAt: null },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    controller.spies.openPopup.mockRejectedValueOnce(new Error('No active browser window'))
    controller.triggerCommand('add-link')
    await flushMicrotasks()

    const req = fetchSpy.mock.calls[0][0] as Request
    expect(req.url).toBe('https://litekeep.example.com/api/v1/bookmarks')
    expect(req.method).toBe('POST')
    expect(controller.spies.setBadgeText).toHaveBeenCalledWith({ tabId: 42, text: '✓' })
  })

  it('saves highlighted text selection from context menu', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'bm_txt',
          createdAt: '2026-12-20T00:00:00.000Z',
          modifiedAt: null,
          title: null,
          archived: false,
          favourited: false,
          taggingStatus: null,
          summarizationStatus: null,
          note: null,
          summary: null,
          source: 'extension',
          userId: 'user_1',
          tags: [],
          assets: [],
          content: { type: 'text', text: 'Selected quote' },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    controller.triggerContextMenuClick({ menuItemId: 'litekeep-save-bookmark', selectionText: '  Selected quote  ' })
    await flushMicrotasks()

    const req = fetchSpy.mock.calls[0][0] as Request
    expect(await req.clone().json()).toEqual({
      type: 'text',
      text: 'Selected quote',
      sourceUrl: 'https://example.com/article',
      source: 'extension',
    })
  })

  it('checks bookmark state on tab updates and responds to BOOKMARK_REFRESH_BADGE asynchronously', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ bookmarkId: 'bm_existing' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    controller.triggerTabUpdated(42, { status: 'complete' }, { id: 42, url: 'https://example.com/article' })
    await flushMicrotasks()

    const req = fetchSpy.mock.calls[0][0] as Request
    expect(req.url).toBe(
      'https://litekeep.example.com/api/v1/bookmarks/check-url?url=https%3A%2F%2Fexample.com%2Farticle',
    )
    expect(req.method).toBe('GET')
    expect(controller.spies.setBadgeText).toHaveBeenCalledWith({ tabId: 42, text: '✓' })

    const result = await controller.triggerMessage({
      type: 'BOOKMARK_REFRESH_BADGE',
      url: 'https://example.com/article',
      bookmarked: false,
    })

    expect(result.asyncHandled).toBe(true)
    expect(result.response).toEqual({ ok: true })
    expect(controller.spies.setBadgeText).toHaveBeenLastCalledWith({ tabId: 42, text: '' })
  })
})
