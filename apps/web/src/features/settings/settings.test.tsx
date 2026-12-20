import type { WebClientConfig, ZWhoAmIUser } from '@/api'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { Toaster } from '@/components/ui'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import { AuthSessionProvider, ClientConfigProvider, ThemeProvider, UserSettingsProvider } from '@/session'
import { SettingsPage } from './settings-page'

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
  search: { semanticSearchEnabled: false, warmOnFocus: false },
  crawler: { videoDownloadOnDemand: false },
  legal: {},
  problemReports: { enabled: false },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

const defaultUser: ZWhoAmIUser = {
  id: 'u_1',
  name: 'Alex Morgan',
  email: 'alex@example.com',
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

function createSettingsFetchMock(settingsOverrides: Record<string, unknown> = {}) {
  const calls: { method: string; url: string; body?: unknown }[] = []

  const handlers: Record<string, (body: unknown) => Response> = {
    'GET /api/v1/users/me/settings': () =>
      jsonRes({
        bookmarkClickAction: 'open_original_link',
        archiveDisplayBehaviour: 'show',
        timezone: 'UTC',
        backupsEnabled: false,
        backupsFrequency: 'daily',
        backupsRetentionDays: 30,
        readerFontSize: null,
        readerLineHeight: null,
        readerFontFamily: null,
        autoTaggingEnabled: null,
        autoSummarizationEnabled: null,
        tagStyle: 'as-generated',
        curatedTagIds: null,
        inferredTagLang: null,
        ...settingsOverrides,
      }),
    'PATCH /api/v1/users/me/profile': () => new Response(null, { status: 204 }),
    'PATCH /api/v1/users/me/settings': () => new Response(null, { status: 204 }),
    'GET /api/v1/users/me': () => jsonRes(defaultUser),
    'GET /api/auth/get-session': () =>
      jsonRes({ session: { id: 's1', userId: 'u_1', expiresAt: '2030-01-01' }, user: defaultUser }),
    'GET /api/v1/api-keys': () => jsonRes({ keys: [] }),
    'POST /api/v1/api-keys': body =>
      jsonRes(
        {
          id: 'k_1',
          name: (body as { name: string }).name,
          key: 'ak1_live_secret_value',
          keyStart: 'ak1_live',
          scopes: ['fullaccess'],
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        201,
      ),
    'GET /api/v1/prompts': () => jsonRes({ prompts: [] }),
    'POST /api/v1/prompts': body => jsonRes({ id: 'p_1', ...(body as Record<string, unknown>) }, 201),
    'GET /api/v1/tags': () =>
      jsonRes({
        tags: [
          { id: 't_1', name: 'Read Later', numBookmarks: 3 },
          { id: 't_2', name: 'read-later', numBookmarks: 1 },
          { id: 't_unused', name: 'stale', numBookmarks: 0 },
        ],
        nextCursor: null,
      }),
    'POST /api/v1/tags/merge': () => jsonRes({ mergedIntoTagId: 't_1', deletedTags: ['t_2'] }),
    'GET /api/v1/rules': () => jsonRes({ rules: [] }),
    'GET /api/v1/lists': () => jsonRes({ lists: [] }),
    'GET /api/v1/feeds': () => jsonRes({ feeds: [] }),
    'GET /api/v1/users/me/storage': () => jsonRes({ totalAssets: 0, totalAssetSize: 0, storageQuota: null }),
    'GET /api/v1/assets': () => jsonRes({ assets: [], nextCursor: null, totalCount: 0, totalSize: 0 }),
    'GET /api/v1/backups': () => jsonRes({ backups: [] }),
    'POST /api/v1/backups': () =>
      jsonRes(
        {
          id: 'bk_1',
          userId: 'u_1',
          assetId: null,
          createdAt: '2026-12-20T00:00:00.000Z',
          size: 2048,
          bookmarkCount: 12,
          status: 'success',
        },
        201,
      ),
    'GET /api/v1/import-sessions': () =>
      jsonRes({
        sessions: [
          {
            id: 'imp_1',
            name: 'Chrome Export',
            rootListId: 'l_1',
            status: 'completed',
            createdAt: '2026-12-20T00:00:00.000Z',
            totalBookmarks: 5,
            pendingBookmarks: 0,
            processingBookmarks: 0,
            completedBookmarks: 5,
            failedBookmarks: 0,
          },
        ],
      }),
    'GET /api/v1/import-sessions/imp_1': () =>
      jsonRes({
        id: 'imp_1',
        name: 'Chrome Export',
        rootListId: 'l_1',
        status: 'completed',
        createdAt: '2026-12-20T00:00:00.000Z',
        totalBookmarks: 5,
        pendingBookmarks: 0,
        processingBookmarks: 0,
        completedBookmarks: 5,
        failedBookmarks: 0,
      }),
    'GET /api/v1/import-sessions/imp_1/results': () =>
      jsonRes({
        items: [
          {
            id: 'res_1',
            url: 'https://example.com',
            title: 'Imported Link',
            status: 'completed',
            resultBookmarkId: 'bm_99',
          },
        ],
        nextCursor: null,
      }),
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

function renderSettings(initialUrl: string, user: ZWhoAmIUser | null = defaultUser) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={defaultConfig}>
          <AuthSessionProvider initialUser={user}>
            <UserSettingsProvider>
              <Router
                initialUrl={initialUrl}
                routes={[
                  { path: '/settings/*', component: SettingsPage },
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

describe('web settings workspace', () => {
  it('redirects unauthenticated users to sign in', async () => {
    createSettingsFetchMock()
    renderSettings('/settings/info', null)

    await screen.findByTestId('signin')
  })

  it('omits subscription navigation and supports profile updates', async () => {
    const { calls } = createSettingsFetchMock()
    renderSettings('/settings/info')

    await screen.findByText('Basic details')
    expect(screen.queryByRole('link', { name: /subscription$/i })).toBeNull()
    expect(screen.queryByRole('link', { name: /billing/i })).toBeNull()

    const nameInput = screen.getByDisplayValue('Alex Morgan')
    fireEvent.input(nameInput, { target: { value: 'Alex Updated' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.method === 'PATCH' &&
            c.url === '/api/v1/users/me/profile' &&
            (c.body as { name?: string })?.name === 'Alex Updated',
        ),
      ).toBe(true)
    })
  })

  it('creates an API key while excluding subscription scopes and reveals secret once', async () => {
    createSettingsFetchMock()
    renderSettings('/settings/api-keys')

    await screen.findByRole('heading', { name: 'API keys' })
    fireEvent.click(screen.getByRole('button', { name: 'Create API key' }))
    flush()

    const keyNameInput = await screen.findByLabelText('Name')
    fireEvent.input(keyNameInput, { target: { value: 'Extension Key' } })
    flush()

    fireEvent.click(screen.getByRole('tab', { name: 'Limited scopes' }))
    flush()
    expect(screen.queryByText('subscriptions')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Full access' }))
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await screen.findByText('ak1_live_secret_value')
  })

  it('detects and merges duplicate tags and triggers backups and import session detail view', async () => {
    const { calls } = createSettingsFetchMock()
    renderSettings('/settings/cleanups')

    await screen.findByText('Duplicate tag detector')
    await screen.findByText('Read Later (3)')
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }))

    await waitFor(() => {
      expect(calls.some(c => c.method === 'POST' && c.url === '/api/v1/tags/merge')).toBe(true)
    })

    cleanup()
    renderSettings('/settings/import/imp_1')
    await screen.findByText('Chrome Export')
    await screen.findByText('Imported Link')
    fireEvent.click(screen.getByRole('tab', { name: 'Accepted' }))
    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.method === 'GET' &&
            c.url.includes('/api/v1/import-sessions/imp_1/results') &&
            c.url.includes('filter=accepted'),
        ),
      ).toBe(true)
    })
  })

  it('supports reading typography, AI prompts, rules, feeds, and webhooks tabs', async () => {
    const { calls } = createSettingsFetchMock()
    renderSettings('/settings/reading')

    await screen.findByText('Reader settings')
    fireEvent.click(screen.getByRole('button', { name: 'All devices' }))
    await waitFor(() => {
      expect(calls.some(c => c.method === 'PATCH' && c.url === '/api/v1/users/me/settings')).toBe(true)
    })

    cleanup()
    renderSettings('/settings/ai')
    await screen.findByText('AI preferences')
    const promptInput = screen.getByLabelText('Add a custom prompt')
    fireEvent.input(promptInput, { target: { value: 'Always use lowercase' } })
    flush()
    const promptForm = promptInput.closest('form')!
    fireEvent.submit(promptForm)
    await waitFor(() => {
      expect(calls.some(c => c.method === 'POST' && c.url === '/api/v1/prompts')).toBe(true)
    })

    cleanup()
    renderSettings('/settings/rules')
    await screen.findByRole('button', { name: 'New rule' })
    fireEvent.click(screen.getByRole('button', { name: 'New rule' }))
    flush()
    await screen.findByLabelText('Rule name')

    cleanup()
    renderSettings('/settings/feeds')
    await screen.findByRole('heading', { name: 'RSS subscriptions' })

    cleanup()
    renderSettings('/settings/webhooks')
    await screen.findByRole('heading', { name: 'Webhooks' })

    cleanup()
    renderSettings('/settings/broken-links')
    await screen.findByRole('heading', { name: 'Broken links' })

    cleanup()
    renderSettings('/settings/backups')
    await screen.findByText('Your backups')
    fireEvent.click(screen.getByRole('button', { name: 'Create backup' }))
    await waitFor(() => {
      expect(calls.some(c => c.method === 'POST' && c.url === '/api/v1/backups')).toBe(true)
    })

    cleanup()
    renderSettings('/settings/assets')
    const sortSelect = await screen.findByLabelText('Sort attachments')
    fireEvent.change(sortSelect, { target: { value: 'newest' } })
    await waitFor(() => {
      expect(
        calls.some(c => c.method === 'GET' && c.url.includes('/api/v1/assets') && c.url.includes('sortBy=newest')),
      ).toBe(true)
    })
  })

  it('selects backend defaults for bookmark click action and UTC timezone on preferences tab', async () => {
    const { calls } = createSettingsFetchMock({
      bookmarkClickAction: 'expand_bookmark_preview',
      archiveDisplayBehaviour: 'show',
      timezone: 'UTC',
    })
    renderSettings('/settings/preferences')

    const clickActionSelect = await screen.findByLabelText<HTMLSelectElement>('Bookmark click action')
    const timezoneSelect = screen.getByLabelText<HTMLSelectElement>('Timezone')
    await waitFor(() => {
      expect(clickActionSelect.value).toBe('expand_bookmark_preview')
      expect(timezoneSelect.value).toBe('UTC')
    })

    fireEvent.change(clickActionSelect, { target: { value: 'open_original_link' } })
    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.method === 'PATCH' &&
            c.url === '/api/v1/users/me/settings' &&
            (c.body as { bookmarkClickAction?: string })?.bookmarkClickAction === 'open_original_link',
        ),
      ).toBe(true)
    })
  })

  it('interpolates import labels and session metadata without raw placeholders', async () => {
    createSettingsFetchMock()
    renderSettings('/settings/import')

    await screen.findByText('Chrome Export')
    expect(screen.getByLabelText('Source')).toBeTruthy()
    expect(screen.getByText('Import from Browser HTML')).toBeTruthy()
    expect(screen.getByText('5 completed')).toBeTruthy()
    expect(screen.getByText(/^Created /)).toBeTruthy()
    expect(document.body.textContent).not.toContain('{{')
  })
})
