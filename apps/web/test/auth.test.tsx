import type { WebClientConfig } from '@/api'
import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearQueryCache } from '@/api'
import { Toaster } from '@/components/ui'
import {
  CheckEmailPage,
  ForgotPasswordPage,
  InviteAcceptPage,
  LogoutPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
  VerifyEmailPage,
} from '@/features/auth'
import { I18nProvider } from '@/i18n/i18n'
import { Router } from '@/router'
import { AuthSessionProvider, ClientConfigProvider, ThemeProvider } from '@/session'

const baseConfig: WebClientConfig = {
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
  problemReports: { enabled: false },
  disableNewReleaseCheck: false,
  oauthProviders: [],
}

function renderWithAuth(initialUrl: string, config: WebClientConfig = baseConfig) {
  return render(() => (
    <I18nProvider>
      <ThemeProvider>
        <ClientConfigProvider initialConfig={config}>
          <AuthSessionProvider initialUser={null}>
            <Router
              initialUrl={initialUrl}
              routes={[
                { path: '/signin', component: SignInPage },
                { path: '/signup', component: SignUpPage },
                { path: '/forgot-password', component: ForgotPasswordPage },
                { path: '/reset-password', component: ResetPasswordPage },
                { path: '/invite/:token', component: InviteAcceptPage },
                { path: '/check-email', component: CheckEmailPage },
                { path: '/verify-email', component: VerifyEmailPage },
                { path: '/logout', component: LogoutPage },
                { path: '/dashboard/bookmarks', component: () => <div data-testid="home">Dashboard</div> },
              ]}
            >
              <Toaster />
            </Router>
          </AuthSessionProvider>
        </ClientConfigProvider>
      </ThemeProvider>
    </I18nProvider>
  ))
}

afterEach(() => {
  clearQueryCache()
  cleanup()
})

describe('auth flows', () => {
  it('validates and signs in with email and redirects to next path', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/auth/sign-in/email') {
        return new Response(
          JSON.stringify({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, token: 't1' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/auth/get-session') {
        return new Response(
          JSON.stringify({
            session: { id: 's1', userId: 'u1', expiresAt: '2030-01-01' },
            user: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === '/api/v1/users/me') {
        return new Response(
          JSON.stringify({ id: 'u1', name: 'Ada', email: 'ada@example.com', localUser: true, role: 'user' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWithAuth('/signin?next=%2Fdashboard%2Fbookmarks')

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    flush()
    expect(screen.getByText('Enter a valid email address, like name@example.com')).toBeTruthy()

    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => {
      expect(screen.getByTestId('home').textContent).toBe('Dashboard')
    })
  })

  it('shows disabled signups message and routes verification flow on signup', async () => {
    renderWithAuth('/signup', {
      ...baseConfig,
      auth: { ...baseConfig.auth, disableSignups: true },
    })
    expect(screen.getByText('Sign-ups are disabled on this server.')).toBeTruthy()
    cleanup()

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ user: { id: 'u2', email: 'new@example.com' }, token: null }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    )

    renderWithAuth('/signup')
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'New User' } })
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } })
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret1234' } })
    fireEvent.input(screen.getByLabelText('Confirm password'), { target: { value: 'secret1234' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => {
      expect(screen.getByText('Check your email')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeTruthy()
    })
  })

  it('shows demo credentials, invalid credential error, email verification, and logout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (url === '/api/auth/sign-in/email') {
          return new Response(JSON.stringify({ message: 'Invalid password' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/auth/verify-email')) {
          return new Response(JSON.stringify({ status: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/api/auth/sign-out') {
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      }),
    )

    renderWithAuth('/signin', {
      ...baseConfig,
      demoMode: { email: 'demo@example.com', password: 'demopassword' },
      oauthProviders: [{ id: 'oidc', name: 'OIDC' }],
    })

    expect(screen.getByText('Demo mode credentials pre-filled')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in with OIDC' })).toBeTruthy()
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => {
      expect(screen.getByText('Incorrect email or password.')).toBeTruthy()
    })
    cleanup()

    renderWithAuth('/verify-email?token=verify-abc')
    await waitFor(() => {
      expect(screen.getByText('Email verified. Redirecting to sign in...')).toBeTruthy()
    })
    cleanup()

    renderWithAuth('/logout')
    await waitFor(() => {
      expect(screen.getByText('Welcome back')).toBeTruthy()
    })
  })

  it('handles forgot password, reset password, and invite acceptance', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/auth/request-password-reset') {
        return new Response(JSON.stringify({ status: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url === '/api/v1/invites/tok-123') {
        return new Response(JSON.stringify({ email: 'invited@example.com', expired: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    renderWithAuth('/forgot-password')
    fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } })
    flush()
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
    await waitFor(() => {
      expect(screen.getByText('If an account matches that email, a password reset link is on the way.')).toBeTruthy()
    })
    cleanup()

    renderWithAuth('/reset-password')
    expect(screen.getByText('This reset link is missing or has expired.')).toBeTruthy()
    cleanup()

    renderWithAuth('/invite/tok-123')
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('invited@example.com')
    })
  })
})
