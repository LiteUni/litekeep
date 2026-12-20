import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { toast, Toaster } from '@/components/ui'
import { BookmarksHomePage, EditorCard } from '@/features/bookmarks'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import {
  AuthSessionProvider,
  clearBookmarkSelection,
  ClientConfigProvider,
  ThemeProvider,
  updateLocalSettings,
  UserSettingsProvider,
} from '@/session'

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
  search: { semanticSearchEnabled: false, warmOnFocus: false },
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

function makeSampleBookmarks(): ZBookmark[] {
  return [
    {
      id: 'bm-link',
      createdAt: new Date('2026-01-10T10:00:00.000Z'),
      modifiedAt: null,
      title: 'SolidJS Guide',
      archived: false,
      favourited: false,
      taggingStatus: 'success',
      summarizationStatus: null,
      embeddingStatus: null,
      note: 'Great reactive guide',
      summary: null,
      source: 'web',
      userId: 'u-1',
      tags: [{ id: 't-1', name: 'solid', attachedBy: 'human' }],
      assets: [],
      content: {
        type: 'link',
        url: 'https://solidjs.com/docs',
        title: 'SolidJS Docs',
        description: 'Fine-grained reactivity',
        crawledAt: new Date('2026-01-10T10:01:00.000Z'),
      },
    },
    {
      id: 'bm-note',
      createdAt: new Date('2026-01-09T10:00:00.000Z'),
      modifiedAt: null,
      title: 'Architecture Note',
      archived: false,
      favourited: true,
      taggingStatus: null,
      summarizationStatus: null,
      embeddingStatus: null,
      note: null,
      summary: null,
      source: 'web',
      userId: 'u-1',
      tags: [],
      assets: [],
      content: { type: 'text', text: '# Design Notes\nKeep state minimal.' },
    },
    {
      id: 'bm-pdf',
      createdAt: new Date('2026-01-08T10:00:00.000Z'),
      modifiedAt: null,
      title: null,
      archived: false,
      favourited: false,
      taggingStatus: null,
      summarizationStatus: null,
      embeddingStatus: null,
      note: null,
      summary: null,
      source: 'web',
      userId: 'u-1',
      tags: [],
      assets: [],
      content: {
        type: 'asset',
        assetType: 'pdf',
        assetId: 'asset-pdf-1',
        fileName: 'paper.pdf',
      },
    },
  ]
}

function renderWithProviders(ui: () => ReturnType<typeof BookmarksHomePage>) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={testConfig}>
          <AuthSessionProvider initialUser={testUser}>
            <UserSettingsProvider>
              <Router initialUrl="/dashboard/bookmarks">
                {ui()}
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
  clearBookmarkSelection()
  clearQueryCache()
  updateLocalSettings({ gridLayout: 'masonry', gridColumns: 3, showNewItemCard: false })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  cleanup()
})

describe('bookmarks feature', () => {
  it('renders link/note/pdf cards, switches layouts, toggles fav/archive, and supports bulk actions', async () => {
    const sample = makeSampleBookmarks()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/bookmarks?')) {
        return new Response(JSON.stringify({ bookmarks: sample, nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/users/me/settings') {
        return new Response(JSON.stringify({ bookmarkClickAction: 'expand_bookmark_preview' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/tags') {
        return new Response(
          JSON.stringify({ tags: [{ id: 't-1', name: 'solid', numBookmarks: 1 }], nextCursor: null }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      }
      if (url === '/api/v1/lists') {
        return new Response(
          JSON.stringify({
            lists: [
              {
                id: 'l-1',
                name: 'Reading',
                icon: '📚',
                type: 'manual',
                userRole: 'owner',
                public: false,
                hasCollaborators: false,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/bookmarks/bm-link' && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ ...sample[0], favourited: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/lists/l-1/bookmarks/bm-link' && init?.method === 'PUT') {
        return new Response(null, { status: 204 })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWithProviders(() => <BookmarksHomePage />)

    await waitFor(() => {
      expect(screen.getByText('SolidJS Guide')).toBeTruthy()
      expect(screen.getByText('Architecture Note')).toBeTruthy()
      expect(screen.getByText('paper.pdf')).toBeTruthy()
      expect(screen.getByText('#solid')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'View options' }))
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }))
    flush()
    expect(screen.getByRole('button', { name: 'Compact' }).getAttribute('aria-pressed')).toBe('true')

    const favButtons = screen.getAllByRole('button', { name: 'Favourite' })
    fireEvent.click(favButtons[0])
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/bookmarks/bm-link',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ favourited: true }),
        }),
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Bulk edit' }))
    flush()
    const checkboxes = screen.getAllByRole('checkbox', { name: 'Select' })
    fireEvent.click(checkboxes[0])
    flush()

    fireEvent.click(screen.getByRole('button', { name: 'Add to list' }))
    flush()
    await waitFor(() => {
      expect(screen.getByText('Reading')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('Reading'))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/lists/l-1/bookmarks/bm-link',
        expect.objectContaining({ method: 'PUT' }),
      )
    })
  })

  it('creates link, note, and multi-url bookmarks in EditorCard', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/v1/bookmarks' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'created-1', alreadyExists: false }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWithProviders(() => <EditorCard />)

    const input = screen.getByLabelText('New bookmark')
    fireEvent.input(input, { target: { value: 'https://example.org/post' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/bookmarks',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ type: 'link', url: 'https://example.org/post', source: 'web' }),
        }),
      )
      expect((input as HTMLTextAreaElement).value).toBe('')
    })
    flush()

    fireEvent.input(input, {
      target: { value: 'https://a.example.com\nhttps://b.example.com' },
    })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    flush()

    expect(screen.getByText('Importing URLs as separate bookmarks?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Import as separate bookmarks' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/bookmarks',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ type: 'link', url: 'https://b.example.com', source: 'web' }),
        }),
      )
    })
  })

  it('keeps card menus and tags modal mounted across refetches and pending crawl polls', async () => {
    const initial = makeSampleBookmarks()
    const pendingBookmark: ZBookmark = {
      ...initial[0],
      createdAt: new Date(),
      taggingStatus: 'pending',
      content: {
        ...(initial[0].content as Extract<ZBookmark['content'], { type: 'link' }>),
        crawledAt: null,
        crawlStatus: 'pending',
      },
    }
    let currentTags = [...pendingBookmark.tags]
    let bookmarkFetchCount = 0

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/bookmarks?')) {
        bookmarkFetchCount += 1
        return new Response(
          JSON.stringify({
            bookmarks: [{ ...pendingBookmark, tags: [...currentTags] }],
            nextCursor: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/bookmarks/bm-link/tags' && init?.method === 'POST') {
        currentTags = [...currentTags, { id: 't-new', name: 'reactivity', attachedBy: 'human' }]
        return new Response(JSON.stringify({ attached: ['t-new'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.startsWith('/api/v1/tags')) {
        return new Response(
          JSON.stringify({ tags: [{ id: 't-1', name: 'solid', numBookmarks: 1 }], nextCursor: null }),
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

    renderWithProviders(() => <BookmarksHomePage />)

    await waitFor(() => {
      expect(screen.getByText('SolidJS Guide')).toBeTruthy()
    })

    const moreButtons = screen.getAllByRole('button', { name: 'More options' })
    fireEvent.click(moreButtons[0])
    flush()

    const editTagsItem = await screen.findByRole('menuitem', { name: 'Edit tags' })
    await waitFor(
      () => {
        expect(bookmarkFetchCount).toBeGreaterThanOrEqual(2)
      },
      { timeout: 2500 },
    )
    expect(editTagsItem.isConnected).toBe(true)

    fireEvent.click(editTagsItem)
    flush()

    const tagInput = await screen.findByPlaceholderText('Search or create tags...')
    fireEvent.input(tagInput, { target: { value: 'reactivity' } })
    flush()
    fireEvent.submit(tagInput.closest('form')!)

    await waitFor(() => {
      expect(screen.getAllByText('#reactivity').length).toBeGreaterThanOrEqual(2)
    })
    expect(screen.getByRole('dialog', { name: 'Edit tags' }).isConnected).toBe(true)
  })
})
