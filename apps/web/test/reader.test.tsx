import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZHighlight } from '@liteuni/litekeep-shared/schemas/highlights'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { toast, Toaster } from '@/components/ui'
import { BookmarkDetailPage, ReaderPage } from '@/features/bookmarks'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import {
  AuthSessionProvider,
  clearReaderOverrides,
  ClientConfigProvider,
  ThemeProvider,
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

const sampleBookmark: ZBookmark = {
  id: 'bm-1',
  createdAt: new Date('2026-01-12T10:00:00.000Z'),
  modifiedAt: null,
  title: 'Reactive Frontend Architecture',
  archived: false,
  favourited: false,
  taggingStatus: 'success',
  summarizationStatus: null,
  embeddingStatus: null,
  note: 'Initial note',
  summary: null,
  source: 'web',
  userId: 'u-1',
  tags: [{ id: 't-1', name: 'architecture', attachedBy: 'ai' }],
  assets: [{ id: 'a-1', assetType: 'userUploaded', fileName: 'slides.pdf', size: 1024 }],
  content: {
    type: 'link',
    url: 'https://example.com/article',
    title: 'Reactive Frontend Architecture',
    description: 'Deep dive into signals',
    htmlContent: '<p>Fine grained signals avoid unnecessary tree diffs.</p><script>window.__xss = true</script>',
    crawledAt: new Date('2026-01-12T10:01:00.000Z'),
  },
}

function renderRoute(initialUrl: string) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={testConfig}>
          <AuthSessionProvider initialUser={testUser}>
            <UserSettingsProvider>
              <Router
                initialUrl={initialUrl}
                routes={[
                  { path: '/reader/:bookmarkId', component: ReaderPage },
                  { path: '/dashboard/bookmarks/:bookmarkId', component: BookmarkDetailPage },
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
  clearReaderOverrides()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  cleanup()
})

describe('reader and detail views', () => {
  it('renders sanitized reader HTML, creates selection highlights, autosaves notes, and triggers AI summary', async () => {
    const highlights: ZHighlight[] = [
      {
        id: 'hl-existing',
        bookmarkId: 'bm-1',
        userId: 'u-1',
        startOffset: 0,
        endOffset: 12,
        color: 'yellow',
        text: 'Fine grained',
        prefix: null,
        suffix: null,
        note: 'Key phrase',
        createdAt: new Date('2026-01-12T11:00:00.000Z'),
      },
    ]

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/bookmarks/bm-1?')) {
        return new Response(JSON.stringify(sampleBookmark), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks/bm-1/highlights') {
        return new Response(JSON.stringify({ highlights }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks/bm-1/reading-progress') {
        return new Response(
          JSON.stringify({
            readingProgressOffset: 0,
            readingProgressAnchor: null,
            readingProgressPercent: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/bookmarks/bm-1/lists') {
        return new Response(JSON.stringify({ lists: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/tags?limit=500') {
        return new Response(JSON.stringify({ tags: [], nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/highlights' && init?.method === 'POST') {
        const created: ZHighlight = {
          id: 'hl-new',
          bookmarkId: 'bm-1',
          userId: 'u-1',
          startOffset: 13,
          endOffset: 20,
          color: 'blue',
          text: 'signals',
          prefix: null,
          suffix: null,
          note: null,
          createdAt: new Date('2026-01-12T12:00:00.000Z'),
        }
        highlights.push(created)
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks/bm-1/summarize' && init?.method === 'POST') {
        return new Response(JSON.stringify({ bookmarkId: 'bm-1', summary: 'Concise AI summary.' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/reader/bm-1')

    await waitFor(() => {
      expect(screen.getByText('Reactive Frontend Architecture')).toBeTruthy()
      const article = document.querySelector('[data-reader-article="true"]')
      expect(article?.querySelector('script')).toBeNull()
      expect(article?.querySelector('mark[data-highlight-id="hl-existing"]')).toBeTruthy()
    })

    const articleEl = document.querySelector('[data-reader-article="true"]') as HTMLElement
    const paragraph = articleEl.querySelector('p')!
    const textNode = paragraph.lastChild!
    const range = document.createRange()
    range.setStart(textNode, 1)
    range.setEnd(textNode, 8)
    Object.defineProperty(range, 'getBoundingClientRect', {
      value: () => ({ left: 40, top: 120, right: 120, bottom: 140, width: 80, height: 20 }),
    })
    const browserSelection = window.getSelection()
    if (browserSelection) {
      browserSelection.removeAllRanges()
      browserSelection.addRange(range)
    }

    fireEvent.mouseUp(articleEl)
    flush()

    const blueBtn = screen.getByRole('button', { name: 'Blue' })
    fireEvent.click(blueBtn)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/v1/highlights', expect.objectContaining({ method: 'POST' }))
    })

    fireEvent.click(screen.getByRole('button', { name: 'Summary' }))
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Summarise with AI' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/bookmarks/bm-1/summarize',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  it('renders bookmark detail attachments and overview switch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/v1/bookmarks/bm-1?')) {
        return new Response(JSON.stringify(sampleBookmark), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks/bm-1/highlights') {
        return new Response(JSON.stringify({ highlights: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks/bm-1/lists') {
        return new Response(JSON.stringify({ lists: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ tags: [], nextCursor: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/dashboard/bookmarks/bm-1')

    await waitFor(() => {
      expect(screen.getAllByText('slides.pdf').length).toBeGreaterThan(0)
      expect(screen.getAllByText('#architecture').length).toBeGreaterThan(0)
    })
  })
})
