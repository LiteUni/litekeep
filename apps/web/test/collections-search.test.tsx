import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { toast, Toaster } from '@/components/ui'
import { CleanupsPage, ListsPage, PublicListPage, TagsPage } from '@/features/collections'
import { SearchPage } from '@/features/search'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import { AuthSessionProvider, ClientConfigProvider, ThemeProvider, UserSettingsProvider } from '@/session'

const testConfig: WebClientConfig = {
  publicUrl: 'http://localhost:5173',
  publicApiUrl: 'http://localhost:3000',
  auth: { disableSignups: false, disablePasswordAuth: false, oauthAutoRedirect: false },
  inference: {
    isConfigured: true,
    inferredTagLang: 'english',
    enableAutoTagging: true,
    enableAutoSummarization: true,
  },
  chat: { enabled: false },
  search: { semanticSearchEnabled: true, warmOnFocus: false },
  crawler: { videoDownloadOnDemand: false },
  legal: {},
  problemReports: { enabled: false },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

const testUser: ZWhoAmIUser = {
  id: 'u-1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
  localUser: true,
  role: 'user',
}

function renderFeatureRoute(initialUrl: string) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={testConfig}>
          <AuthSessionProvider initialUser={testUser}>
            <UserSettingsProvider>
              <Router
                initialUrl={initialUrl}
                routes={[
                  { path: '/dashboard/search', component: SearchPage },
                  { path: '/dashboard/lists', component: ListsPage },
                  { path: '/dashboard/tags', component: TagsPage },
                  { path: '/dashboard/cleanups', component: CleanupsPage },
                  { path: '/public/lists/:listId', component: PublicListPage },
                ]}
              >
                <Toaster />
              </Router>
            </UserSettingsProvider>
          </AuthSessionProvider>
        </ClientConfigProvider>
      </ThemeProvider>
    </I18nProvider>
  ))
}

afterEach(() => {
  toast.dismiss()
  clearQueryCache()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  cleanup()
})

describe('search and collections features', () => {
  it('toggles search filter chips and normalizes type filters', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/bookmarks')) {
        return new Response(JSON.stringify({ bookmarks: [], nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.startsWith('/api/v1/tags')) {
        return new Response(
          JSON.stringify({ tags: [{ id: 't-1', name: 'design', numBookmarks: 4 }], nextCursor: null }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/lists') {
        return new Response(JSON.stringify({ lists: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderFeatureRoute('/dashboard/search')

    fireEvent.click(screen.getByRole('button', { name: 'is:fav' }))
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'type:link' }))

    await waitFor(() => {
      const calledSearch = fetchMock.mock.calls.some(([arg]) => {
        const url = typeof arg === 'string' ? arg : arg.toString()
        const parsed = new URL(url, 'http://localhost')
        return parsed.pathname === '/api/v1/bookmarks/search' && parsed.searchParams.get('q') === 'is:fav is:link'
      })
      expect(calledSearch).toBe(true)
    })
    expect(screen.getByText('Is favourited')).toBeTruthy()
  })

  it('renders nested lists tree, creates a smart list with live preview, and loads public list', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/v1/lists' && (init?.method === undefined || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            lists: [
              {
                id: 'l-root',
                name: 'Engineering',
                icon: '🛠️',
                description: null,
                parentId: null,
                type: 'manual',
                query: null,
                public: false,
                hasCollaborators: false,
                userRole: 'owner',
              },
              {
                id: 'l-child',
                name: 'Frontend',
                icon: '⚡',
                description: null,
                parentId: 'l-root',
                type: 'manual',
                query: null,
                public: true,
                hasCollaborators: false,
                userRole: 'owner',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/lists/stats') {
        return new Response(JSON.stringify({ stats: { 'l-root': 5, 'l-child': 2 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/lists/invitations') {
        return new Response(JSON.stringify({ invitations: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.startsWith('/api/v1/lists/preview-smart-query')) {
        return new Response(JSON.stringify({ count: 3, sample: [{ id: 'b-1', title: 'Sample' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/lists' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'l-smart',
            name: 'Favs',
            icon: '✨',
            type: 'smart',
            query: 'is:fav',
            public: false,
            hasCollaborators: false,
            userRole: 'owner',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/public/lists/l-child') {
        return new Response(
          JSON.stringify({ userId: 'u-1', name: 'Frontend', description: 'UI links', icon: '⚡', ownerName: 'Ada' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.startsWith('/api/public/lists/l-child/bookmarks')) {
        return new Response(
          JSON.stringify({
            list: { icon: '⚡', name: 'Frontend', description: 'UI links', ownerName: 'Ada', numItems: 1 },
            bookmarks: [
              {
                id: 'pub-1',
                createdAt: '2026-01-12T10:00:00.000Z',
                modifiedAt: null,
                title: 'Public Bookmark',
                tags: ['solid'],
                description: 'Shared note',
                bannerImageUrl: null,
                content: { type: 'link', url: 'https://solidjs.com' },
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderFeatureRoute('/dashboard/lists')

    await waitFor(() => {
      expect(screen.getByText('Engineering')).toBeTruthy()
      expect(screen.getByText('Frontend')).toBeTruthy()
      expect(screen.getByText('5')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'New smart list' }))
    flush()
    fireEvent.input(screen.getByLabelText('List name'), { target: { value: 'Favs' } })
    fireEvent.change(screen.getByLabelText('Favourited'), { target: { value: 'yes' } })
    flush()

    await waitFor(() => {
      expect(screen.getByText('3 bookmarks match')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/lists',
        expect.objectContaining({
          method: 'POST',
        }),
      )
    })

    cleanup()
    renderFeatureRoute('/public/lists/l-child')
    await waitFor(() => {
      expect(screen.getByText('Public Bookmark')).toBeTruthy()
      expect(screen.getByText('#solid')).toBeTruthy()
    })
  })

  it('groups tags, deletes unused tags, and merges duplicate tags in cleanups', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/tags?')) {
        return new Response(
          JSON.stringify({
            tags: [
              { id: 't-1', name: 'ReactJS', numBookmarks: 5, numBookmarksByAttachedType: { human: 5, ai: 0 } },
              { id: 't-2', name: 'react-js', numBookmarks: 2, numBookmarksByAttachedType: { human: 0, ai: 2 } },
              { id: 't-3', name: 'stale', numBookmarks: 0, numBookmarksByAttachedType: { human: 0, ai: 0 } },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/tags/unused' && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ deletedTags: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/tags/merge' && init?.method === 'POST') {
        return new Response(JSON.stringify({ mergedIntoTagId: 't-1', deletedTags: ['t-2'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderFeatureRoute('/dashboard/tags')
    await waitFor(() => {
      expect(screen.getByText('#ReactJS')).toBeTruthy()
      expect(screen.getByText('#react-js')).toBeTruthy()
      expect(screen.getByText('#stale')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Delete all unused tags (1)' }))
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/tags/unused', expect.objectContaining({ method: 'DELETE' }))
    })

    cleanup()
    renderFeatureRoute('/dashboard/cleanups')
    await waitFor(() => {
      expect(screen.getByText('Keep #ReactJS')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Keep #ReactJS' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/tags/merge',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ intoTagId: 't-1', fromTagIds: ['t-2'] }),
        }),
      )
    })
  })
})
