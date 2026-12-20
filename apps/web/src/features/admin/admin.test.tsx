import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { Toaster } from '@/components/ui'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import { AuthSessionProvider, ClientConfigProvider, ThemeProvider, UserSettingsProvider } from '@/session'
import { AdminPage } from './admin-page'

const defaultConfig: WebClientConfig = {
  publicUrl: 'http://localhost:5173',
  publicApiUrl: 'http://localhost:3000',
  auth: { disableSignups: false, disablePasswordAuth: false, oauthAutoRedirect: false },
  inference: {
    isConfigured: true,
    inferredTagLang: 'english',
    enableAutoTagging: true,
    enableAutoSummarization: false,
  },
  chat: { enabled: false },
  search: { semanticSearchEnabled: true, warmOnFocus: false },
  crawler: { videoDownloadOnDemand: false },
  legal: {},
  problemReports: { enabled: false },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

const adminUser: ZWhoAmIUser = {
  id: 'u_admin',
  name: 'Admin User',
  email: 'admin@example.com',
  image: null,
  localUser: true,
  role: 'admin',
}

const regularUser: ZWhoAmIUser = {
  id: 'u_user',
  name: 'Regular User',
  email: 'user@example.com',
  image: null,
  localUser: true,
  role: 'user',
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function createAdminFetchMock() {
  const calls: { method: string; url: string; body?: unknown }[] = []

  const handlers: Record<string, (body: unknown) => Response> = {
    'GET /api/v1/users/me/settings': () => jsonRes({}),
    'GET /api/v1/admin/stats': () => jsonRes({ numUsers: 4, numBookmarks: 128 }),
    'GET /api/version': () => jsonRes({ version: '1.2.14' }),
    'GET /api/v1/admin/connections': () =>
      jsonRes({
        searchEngine: { configured: true, connected: true, pluginName: 'Cloudflare D1 FTS5' },
        browser: { configured: true, connected: true, pluginName: 'Cloudflare Browser Run' },
        queue: { configured: true, connected: true, pluginName: 'Cloudflare Queues' },
        vectorStore: { configured: false, connected: false, pluginName: 'Cloudflare Vectorize' },
        storage: { configured: true, connected: true, pluginName: 'Cloudflare R2' },
        ai: { configured: true, connected: true, pluginName: 'Workers AI' },
      }),
    'GET /api/v1/admin/users': () =>
      jsonRes({
        users: [
          {
            id: 'u_admin',
            name: 'Admin User',
            email: 'admin@example.com',
            role: 'admin',
            bookmarkQuota: null,
            storageQuota: null,
          },
          {
            id: 'u_member',
            name: 'Member',
            email: 'member@example.com',
            role: 'user',
            bookmarkQuota: 100,
            storageQuota: 1048576,
          },
        ],
      }),
    'GET /api/v1/admin/users/stats': () =>
      jsonRes({
        u_admin: { numBookmarks: 50, assetSizes: 4096 },
        u_member: { numBookmarks: 12, assetSizes: 1024 },
      }),
    'GET /api/v1/invites': () =>
      jsonRes({
        invites: [
          {
            id: 'inv_1',
            email: 'newbie@example.com',
            createdAt: '2026-12-20T00:00:00.000Z',
            invitedBy: { id: 'u_admin', name: 'Admin User', email: 'admin@example.com' },
          },
        ],
      }),
    'POST /api/v1/invites': body => jsonRes({ id: 'inv_2', email: (body as { email: string }).email }, 201),
    'GET /api/v1/admin/jobs/stats': () =>
      jsonRes({
        crawlStats: { queued: 2, pending: 1, failed: 0 },
        inferenceStats: { queued: 0, pending: 0, failed: 3 },
        indexingStats: { queued: 0 },
        embeddingsStats: { queued: 0, pending: 0, failed: 0 },
        adminMaintenanceStats: { queued: 0 },
        videoStats: { queued: 0 },
        webhookStats: { queued: 0 },
        assetPreprocessingStats: { queued: 0 },
        feedStats: { queued: 1 },
      }),
    'POST /api/v1/admin/jobs/trigger/inference': () => jsonRes({ success: true }),
    'GET /api/v1/admin/bookmarks/bm_42/debug': () =>
      jsonRes({
        id: 'bm_42',
        type: 'link',
        createdAt: '2026-12-20T00:00:00.000Z',
        title: 'Debugged Page',
        taggingStatus: 'success',
        summarizationStatus: 'pending',
        embeddingStatus: 'success',
        userId: 'u_admin',
        linkInfo: { url: 'https://example.com', crawlStatus: 'success', crawlStatusCode: 200 },
      }),
    'POST /api/v1/admin/bookmarks/bm_42/recrawl': () => jsonRes({ success: true }),
  }

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input.toString()
    const path = rawUrl.split('?')[0]
    const method = init?.method ?? 'GET'
    const parsedBody =
      typeof init?.body === 'string' && init.body.length > 0 ? (JSON.parse(init.body) as unknown) : undefined
    calls.push({ method, url: rawUrl, body: parsedBody })

    const handler = handlers[`${method} ${path}`]
    return handler !== undefined ? handler(parsedBody) : jsonRes({})
  })

  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

function renderAdmin(initialUrl: string, user: ZWhoAmIUser = adminUser) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={defaultConfig}>
          <AuthSessionProvider initialUser={user}>
            <UserSettingsProvider>
              <Router
                initialUrl={initialUrl}
                routes={[
                  { path: '/admin/*', component: AdminPage },
                  { path: '/signin', component: () => <div data-testid="signin">Sign in</div> },
                  { path: '/dashboard', component: () => <div data-testid="dashboard">Home</div> },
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

beforeEach(() => {
  if (typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal !== 'function') {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
  }
})

afterEach(() => {
  clearQueryCache()
  cleanup()
  vi.restoreAllMocks()
})

describe('web admin workspace', () => {
  it('blocks non-admin users from accessing admin tools', async () => {
    const { calls } = createAdminFetchMock()
    renderAdmin('/admin/overview', regularUser)

    await screen.findByText('Admins only')
    expect(calls.some(c => c.url.startsWith('/api/v1/admin/'))).toBe(false)
  })

  it('renders server overview stats and infrastructure service connections', async () => {
    createAdminFetchMock()
    renderAdmin('/admin/overview')

    await screen.findByText('128')
    await screen.findByText('1.2.14')
    await screen.findByText('Cloudflare D1 FTS5')
    await screen.findByText('Cloudflare Browser Run')
    await screen.findByText('Cloudflare Queues')
    await screen.findByText('Cloudflare Vectorize')
    await screen.findByText('Cloudflare R2')
    await screen.findByText('Workers AI')
  })

  it('displays users and invites and dispatches new invitations', async () => {
    const { calls } = createAdminFetchMock()
    renderAdmin('/admin/users')

    await screen.findByText('member@example.com')
    await screen.findByText('newbie@example.com')
    await screen.findByText('User invitations (1)')
    expect(document.body.textContent).not.toContain('{{')

    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }))
    flush()
    const emailInput = await screen.findByLabelText('Email address')
    fireEvent.input(emailInput, { target: { value: 'friend@example.com' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }))

    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.method === 'POST' &&
            c.url === '/api/v1/invites' &&
            (c.body as { email?: string })?.email === 'friend@example.com',
        ),
      ).toBe(true)
    })
  })

  it('triggers background jobs with confirmation and looks up bookmarks in debugger', async () => {
    const { calls } = createAdminFetchMock()
    renderAdmin('/admin/jobs')

    await screen.findByText('Failed: 3')
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate AI tags for failed bookmarks' }))
    flush()

    await screen.findByText('Confirm action')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.method === 'POST' &&
            c.url === '/api/v1/admin/jobs/trigger/inference' &&
            (c.body as { type?: string })?.type === 'tag',
        ),
      ).toBe(true)
    })

    cleanup()
    renderAdmin('/admin/tools')
    const idInput = await screen.findByLabelText('Bookmark ID')
    fireEvent.input(idInput, { target: { value: 'bm_42' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }))

    await screen.findByText('Debugged Page')
    fireEvent.click(screen.getByRole('button', { name: 'Recrawl' }))

    await waitFor(() => {
      expect(calls.some(c => c.method === 'POST' && c.url === '/api/v1/admin/bookmarks/bm_42/recrawl')).toBe(true)
    })
  })
})
