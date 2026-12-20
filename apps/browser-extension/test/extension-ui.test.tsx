import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { ExtensionApp } from '@/main'
import { setupChromeMock } from './helpers/chrome-mock'

function makeBookmarkJson(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bm_1',
    createdAt: '2026-12-20T00:00:00.000Z',
    modifiedAt: null,
    title: 'Saved Article Title',
    archived: false,
    favourited: false,
    taggingStatus: 'success',
    summarizationStatus: 'success',
    note: 'Initial note',
    summary: null,
    source: 'extension',
    userId: 'u_1',
    tags: [{ id: 't_1', name: 'reading', attachedBy: 'human' }],
    assets: [],
    alreadyExists: false,
    content: {
      type: 'link',
      url: 'https://example.com/article',
      title: 'Saved Article Title',
      crawledAt: '2026-12-20T00:00:01.000Z',
    },
    ...overrides,
  }
}

function createMockServerFetch() {
  let currentTitle = 'Saved Article Title'
  let attachedTags = [{ id: 't_1', name: 'reading', attachedBy: 'human' }]
  let memberLists = [{ id: 'l_1', name: 'Inbox', icon: '📥', parentId: null, type: 'manual', userRole: 'owner' }]

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })

  const routes: Record<string, (bodyText?: string) => Response> = {
    'GET https://litekeep.example.com/api/health': () => jsonResponse({ status: 'ok', message: 'ok' }),
    'POST https://litekeep.example.com/api/v1/api-keys/exchange': () =>
      jsonResponse(
        {
          id: 'key_ext',
          name: 'LiteKeep Browser Extension',
          key: 'ak1_live',
          keyStart: 'ak1_live',
          scopes: ['fullaccess'],
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        201,
      ),
    'POST https://litekeep.example.com/api/v1/bookmarks': () =>
      jsonResponse(makeBookmarkJson({ title: currentTitle, tags: attachedTags }), 201),
    'GET https://litekeep.example.com/api/v1/bookmarks/bm_1': () =>
      jsonResponse(makeBookmarkJson({ title: currentTitle, tags: attachedTags })),
    'PATCH https://litekeep.example.com/api/v1/bookmarks/bm_1': bodyText => {
      const body = JSON.parse(bodyText ?? '{}') as { title?: string }
      if (body.title !== undefined) currentTitle = body.title
      return jsonResponse(makeBookmarkJson({ title: currentTitle, tags: attachedTags }))
    },
    'DELETE https://litekeep.example.com/api/v1/bookmarks/bm_1': () => new Response(null, { status: 204 }),
    'GET https://litekeep.example.com/api/v1/tags?limit=500': () =>
      jsonResponse({
        tags: [
          { id: 't_1', name: 'reading' },
          { id: 't_2', name: 'solid' },
        ],
        nextCursor: null,
      }),
    'POST https://litekeep.example.com/api/v1/bookmarks/bm_1/tags': () => {
      attachedTags = [...attachedTags, { id: 't_2', name: 'solid', attachedBy: 'human' }]
      return jsonResponse({ attached: ['t_2'] })
    },
    'GET https://litekeep.example.com/api/v1/lists': () => jsonResponse({ lists: memberLists }),
    'GET https://litekeep.example.com/api/v1/bookmarks/bm_1/lists': () => jsonResponse({ lists: memberLists }),
    'DELETE https://litekeep.example.com/api/v1/lists/l_1/bookmarks/bm_1': () => {
      memberLists = []
      return new Response(null, { status: 204 })
    },
  }

  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString()
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    const bodyText =
      typeof init?.body === 'string'
        ? init.body
        : input instanceof Request && method !== 'GET' && method !== 'HEAD'
          ? await input.clone().text()
          : undefined
    const handler = routes[`${method} ${url}`]
    return handler !== undefined ? handler(bodyText) : new Response('Not found', { status: 404 })
  }
}

describe('extension popup and options UI flows', () => {
  let controller: ReturnType<typeof setupChromeMock>

  beforeEach(() => {
    controller = setupChromeMock()
    window.location.hash = '#/'
    document.documentElement.classList.remove('dark')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('walks through server setup, email/password sign-in, instant save, editing, and deletion', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(createMockServerFetch())

    render(() => <ExtensionApp />)

    // Step 1: Server connection page appears when unconfigured
    await screen.findByText('Connect to LiteKeep')
    const serverInput = screen.getByLabelText('Server address')
    fireEvent.input(serverInput, { target: { value: 'https://litekeep.example.com/' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))

    // Step 2: Sign in via password key exchange
    await screen.findByLabelText('Email')
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } })
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'super-secret' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    // Step 3: SavePage automatically saves active tab and transitions to BookmarkSavedPage
    await screen.findByText('Saved to LiteKeep')
    expect(screen.getByText('Saved Article Title')).toBeTruthy()
    expect(screen.getByText('reading')).toBeTruthy()
    await screen.findByRole('button', { name: 'Remove from list Inbox' })

    // Edit title
    fireEvent.click(screen.getByRole('button', { name: 'Edit title' }))
    flush()
    const titleInput = screen.getByLabelText('Bookmark title')
    fireEvent.input(titleInput, { target: { value: 'Updated Bookmark Title' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Save title' }))
    await screen.findByText('Updated Bookmark Title')

    // Remove from list and attach tag via selector
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list Inbox' }))
    await screen.findByText('Not in any list')

    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    flush()
    fireEvent.click(screen.getByRole('option', { name: 'solid' }))
    await screen.findByText('solid')

    // Delete with confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete bookmark' }))
    flush()
    await screen.findByText('Delete bookmark?')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await screen.findByText('Bookmark deleted')
  })

  it('connects using direct API key sign-in and rejects unsupported browser URLs', async () => {
    controller.syncStore.address = 'https://litekeep.example.com'
    controller.setActiveTab({ url: 'chrome://extensions', title: 'Extensions' })

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    render(() => <ExtensionApp />)

    await screen.findByRole('tab', { name: 'API key' })
    fireEvent.click(screen.getByRole('tab', { name: 'API key' }))
    flush()

    fireEvent.input(screen.getByLabelText('API key'), { target: { value: 'ak1_direct' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Connect with API key' }))

    await screen.findByText('Page cannot be bookmarked')
  })

  it('updates theme, badge toggle, SingleFile host permission, and cache clearing in Options', async () => {
    controller.syncStore.address = 'https://litekeep.example.com'
    controller.syncStore.apiKey = 'ak1_valid'
    window.location.hash = '#options'

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'u_1',
          name: 'Alex',
          email: 'alex@example.com',
          image: null,
          localUser: true,
          role: 'user',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    render(() => <ExtensionApp />)

    await screen.findByText('alex@example.com')

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true)
    })

    const singleFileSwitch = screen.getByRole('switch', { name: 'Auto-save SingleFile snapshot' })
    fireEvent.click(singleFileSwitch)
    await waitFor(() => {
      expect(controller.spies.permissionsRequest).toHaveBeenCalledWith({ origins: ['<all_urls>'] })
      expect(controller.syncStore.enableSingleFile).toBe(true)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Clear cache' }))
    await screen.findByText('Badge cache cleared')
  })

  it('opens an initially-open Dialog only after DOM connection', async () => {
    render(() => (
      <Dialog open={true} onOpenChange={() => undefined}>
        <DialogContent>
          <p>Connected modal</p>
        </DialogContent>
      </Dialog>
    ))

    await screen.findByText('Connected modal')
    const dialog = document.querySelector('dialog')
    expect(dialog?.hasAttribute('open')).toBe(true)
  })
})
