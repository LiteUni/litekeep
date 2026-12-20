import { createAuthClient } from 'better-auth/client'
import { ApiError, apiRequest, notifyErrorListeners } from './client'

export interface OAuthProvider {
  id: string
  name: string
}

export interface AuthUser {
  id: string
  name: string
  email: string
  emailVerified?: boolean
  image?: string | null
  role?: 'user' | 'admin' | null
}

interface AuthSession {
  id: string
  userId: string
  expiresAt: string
}

export interface GetSessionResponse {
  session: AuthSession
  user: AuthUser
}

interface SignInEmailRequest {
  email: string
  password: string
  rememberMe?: boolean
}

interface SignUpEmailRequest {
  name: string
  email: string
  password: string
  callbackURL?: string
}

interface ChangePasswordRequest {
  currentPassword: string
  newPassword: string
  revokeOtherSessions?: boolean
}

interface AuthErrorShape {
  status?: number
  statusText?: string
  message?: string
  code?: string
}

const authClient = createAuthClient({
  basePath: '/api/auth',
  fetchOptions: {
    credentials: 'include',
    customFetchImpl: async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const normalizedUrl =
        typeof window !== 'undefined' && rawUrl.startsWith(window.location.origin)
          ? rawUrl.slice(window.location.origin.length)
          : rawUrl
      return globalThis.fetch(normalizedUrl, init)
    },
  },
})

async function unwrapAuth<T>(
  path: string,
  method: string,
  call: () => Promise<{ data: unknown; error: AuthErrorShape | null }>,
): Promise<T> {
  const { data, error } = await call()
  if (error) {
    const status = error.status ?? 400
    const message = error.message ?? error.statusText ?? `Request failed (${status})`
    const apiError = new ApiError(message, status, error.code, error)
    notifyErrorListeners(apiError, path, method)
    throw apiError
  }
  return data as T
}

export const authApi = {
  getSession: async (): Promise<GetSessionResponse | null> =>
    unwrapAuth('/api/auth/get-session', 'GET', async () => authClient.getSession()),

  getProviders: async () => apiRequest<{ providers: OAuthProvider[] }>('/api/auth/providers'),

  signInEmail: async (body: SignInEmailRequest): Promise<{ user: AuthUser; token?: string }> =>
    unwrapAuth('/api/auth/sign-in/email', 'POST', async () => authClient.signIn.email(body)),

  signUpEmail: async (body: SignUpEmailRequest): Promise<{ user: AuthUser; token?: string | null }> =>
    unwrapAuth('/api/auth/sign-up/email', 'POST', async () => authClient.signUp.email(body)),

  signOut: async (): Promise<{ success?: boolean }> =>
    unwrapAuth('/api/auth/sign-out', 'POST', async () => authClient.signOut()),

  sendVerificationEmail: async (email: string, callbackURL = '/verify-email'): Promise<{ status?: boolean }> =>
    unwrapAuth('/api/auth/send-verification-email', 'POST', async () =>
      authClient.sendVerificationEmail({ email, callbackURL }),
    ),

  verifyEmail: async (token: string): Promise<{ status?: boolean }> =>
    unwrapAuth('/api/auth/verify-email', 'GET', async () => authClient.verifyEmail({ query: { token } })),

  requestPasswordReset: async (email: string, redirectTo = '/reset-password'): Promise<{ status?: boolean }> =>
    unwrapAuth('/api/auth/request-password-reset', 'POST', async () =>
      authClient.requestPasswordReset({ email, redirectTo }),
    ),

  resetPassword: async (newPassword: string, token: string): Promise<{ status?: boolean }> =>
    unwrapAuth('/api/auth/reset-password', 'POST', async () => authClient.resetPassword({ newPassword, token })),

  changePassword: async (body: ChangePasswordRequest): Promise<{ token?: string | null }> =>
    unwrapAuth('/api/auth/change-password', 'POST', async () => authClient.changePassword(body)),

  signInSocial: async (provider: string, callbackURL = '/dashboard'): Promise<void> => {
    const result = await unwrapAuth<{ url?: string; redirect?: boolean }>(
      '/api/auth/sign-in/social',
      'POST',
      async () => authClient.signIn.social({ provider, callbackURL }),
    )
    if (result.url !== undefined && result.url.length > 0 && result.redirect !== true) {
      window.location.assign(result.url)
    }
  },
}
