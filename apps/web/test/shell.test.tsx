import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { Toaster } from '@/components/ui'
import { AppShell } from '@/features/shell'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import {
  AuthSessionProvider,
  clearBookmarkSelection,
  ClientConfigProvider,
  ThemeProvider,
  toggleBookmarkSelection,
  UserSettingsProvider,
} from '@/session'

const testConfig: WebClientConfig = {
  publicUrl: 'http://localhost:5173',
  publicApiUrl: 'http://localhost:3000',
  auth: {
    disableSignups: false,
    disablePasswordAuth: false,
    oauthAutoRedirect: false,
  },
  inference: {
    isConfigured: false,
    inferredTagLang: 'english',
    enableAutoTagging: false,
    enableAutoSummarization: false,
  },
  chat: { enabled: false },
  search: { semanticSearchEnabled: false, warmOnFocus: false },
  crawler: { videoDownloadOnDemand: false },
  legal: {},
  problemReports: { enabled: true },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

function renderShell(initialUrl: string, user: ZWhoAmIUser | null) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={testConfig}>
          <AuthSessionProvider initialUser={user}>
            <UserSettingsProvider>
              <Router
                initialUrl={initialUrl}
                routes={[
                  { path: '/signin', component: () => <div data-testid="signin">Sign in page</div> },
                  {
                    path: '/dashboard/*',
                    component: () => (
                      <AppShell>
                        <div data-testid="workspace">Workspace content</div>
                      </AppShell>
                    ),
                  },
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
  clearBookmarkSelection()
  clearQueryCache()
  cleanup()
})

describe('workspace shell', () => {
  it('redirects unauthenticated users to signin with next url', async () => {
    renderShell('/dashboard/bookmarks', null)
    await waitFor(() => {
      expect(screen.getByTestId('signin')).toBeTruthy()
      expect(window.location.search).toContain('next=%2Fdashboard%2Fbookmarks')
    })
  })

  it('renders admin nav for admins, quick-adds links, and opens bulk bar', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/v1/users/me/bookmark-counts') {
        return new Response(JSON.stringify({ numBookmarks: 12, numFavorites: 3, numArchived: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/users/me/has-wrapped') {
        return new Response(JSON.stringify({ hasWrapped: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/users/me/settings') {
        return new Response(JSON.stringify({ tagStyle: 'as-generated' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/bookmarks' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'b1', alreadyExists: false }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderShell('/dashboard/bookmarks', {
      id: 'admin-1',
      name: 'Admin User',
      email: 'admin@example.com',
      image: null,
      localUser: true,
      role: 'admin',
    })

    await waitFor(() => {
      expect(screen.getByTestId('workspace')).toBeTruthy()
      expect(screen.getByText('Admin')).toBeTruthy()
      expect(screen.getByText('12')).toBeTruthy()
    })

    const quickAddInput = screen.getByPlaceholderText('Paste a URL or type a note to save...')
    fireEvent.input(quickAddInput, { target: { value: 'https://solidjs.com' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/bookmarks',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ type: 'link', url: 'https://solidjs.com', source: 'web' }),
        }),
      )
    })

    toggleBookmarkSelection('b1')
    flush()
    expect(screen.getByText('1 selected')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    flush()
    expect(screen.getByPlaceholderText('Jump to page, action, or search...')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
    flush()
    expect(screen.getAllByText('Highlights').length).toBeGreaterThanOrEqual(2)
  })
})
