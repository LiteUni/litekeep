import type { DB } from '@liteuni/litekeep-db'
import type { RateLimitConfig } from '@liteuni/litekeep-shared/ratelimiting'
import type { GenericOAuthConfig } from 'better-auth/plugins'
import {
  createEmailTransporter,
  hasPassword,
  hashPassword,
  logEvent,
  sendPasswordResetEmail,
  sendVerificationEmail,
  verifyPasswordHash,
} from '@liteuni/litekeep-core'
import { db as defaultDb } from '@liteuni/litekeep-db'
import { accounts, sessions, users, verificationTokens } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { getRateLimitClient } from '@liteuni/litekeep-shared/ratelimiting'
import { getReadOnlyModeError } from '@liteuni/litekeep-shared/read-only-mode'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, zUserNameSchema } from '@liteuni/litekeep-shared/schemas/users'
import { validateRedirectUrl } from '@liteuni/litekeep-shared/utils/redirect-url'
import { containsUnsafeUserNameMarkup, normalizeUserNameInput } from '@liteuni/litekeep-shared/utils/user-name'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { genericOAuth } from 'better-auth/plugins'
import { count } from 'drizzle-orm'
import { z } from 'zod'
import { getClientIp } from '../middlewares/client-ip'

const customOauthProviderId = 'custom'
const defaultDisplayName = 'User'
const requestOriginWildcard = '*'

// Restrict Better Auth to the explicit endpoints LiteKeep supports so built-in endpoints cannot bypass app validation
const allowedAuthPaths = new Set([
  '/ok',
  '/error',
  '/get-session',
  '/sign-in/email',
  '/sign-up/email',
  '/sign-out',
  '/send-verification-email',
  '/verify-email',
  '/request-password-reset',
  '/reset-password',
  '/change-password',
  '/sign-in/social',
  '/callback/:id',
])

const passwordAuthPaths = new Set([
  '/sign-in/email',
  '/sign-up/email',
  '/request-password-reset',
  '/reset-password',
  '/change-password',
])

const readOnlyAuthPaths = new Set(['/ok', '/error', '/get-session'])

const sessionAuthPaths = new Set(['/sign-in/email', '/sign-out', '/sign-in/social', '/callback/:id'])

const rateLimits: Partial<Record<string, RateLimitConfig>> = {
  '/sign-in/email': { name: 'auth.login', windowMs: 15 * 60 * 1000, maxRequests: 10 },
  '/sign-up/email': { name: 'auth.signup', windowMs: 60 * 1000, maxRequests: 3 },
  '/send-verification-email': { name: 'auth.sendVerificationEmail', windowMs: 5 * 60 * 1000, maxRequests: 3 },
  '/verify-email': { name: 'auth.verifyEmail', windowMs: 5 * 60 * 1000, maxRequests: 10 },
  '/request-password-reset': { name: 'auth.requestPasswordReset', windowMs: 15 * 60 * 1000, maxRequests: 3 },
  '/reset-password': { name: 'auth.resetPassword', windowMs: 5 * 60 * 1000, maxRequests: 10 },
  '/change-password': { name: 'auth.changePassword', windowMs: 15 * 60 * 1000, maxRequests: 5 },
}

// Per-email limits supplement per-IP limits when client IP cannot be verified behind proxies
const perEmailRateLimits: Partial<Record<string, RateLimitConfig>> = {
  '/sign-in/email': { name: 'auth.login.perEmail', windowMs: 15 * 60 * 1000, maxRequests: 50 },
  '/request-password-reset': { name: 'auth.requestPasswordReset.perEmail', windowMs: 15 * 60 * 1000, maxRequests: 5 },
}

const zSignUpBody = z.object({
  name: zUserNameSchema,
  email: z.string().email(),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
})

const zEmailBody = z.object({ email: z.string() })

export interface OAuthProviderInfo {
  id: string
  name: string
}

function normalizeSafeDisplayName(name: string | null | undefined): string {
  const normalizedName = normalizeUserNameInput(name ?? '')
  return !containsUnsafeUserNameMarkup(name ?? '') && normalizedName.length > 0 ? normalizedName : defaultDisplayName
}

async function isFirstUser(db: DB): Promise<boolean> {
  const [{ count: userCount }] = await db.select({ count: count() }).from(users)
  return userCount === 0
}

function assertWritesAllowed() {
  const message = getReadOnlyModeError(serverConfig)
  if (message !== null) {
    throw new APIError('FORBIDDEN', { message })
  }
}

function getRequestOrigins(request: Request | undefined): string[] {
  if (request === undefined) {
    return []
  }
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const headerHost = request.headers.get('host')
  const host =
    forwardedHost !== undefined && forwardedHost.length > 0
      ? forwardedHost
      : headerHost !== null && headerHost.length > 0
        ? headerHost
        : new URL(request.url).host
  if (host.length === 0) {
    return []
  }
  return [`http://${host}`, `https://${host}`]
}

// "*" in AUTH_TRUSTED_ORIGINS matches the incoming request origin rather than allowing arbitrary origins
function getTrustedOrigins(request: Request | undefined): string[] {
  const origins = ['litekeep://']
  for (const origin of serverConfig.auth.trustedOrigins) {
    if (origin === requestOriginWildcard) {
      origins.push(...getRequestOrigins(request))
    } else {
      origins.push(origin)
    }
  }
  return origins
}

function getRequestEmail(body: unknown) {
  const parsed = zEmailBody.safeParse(body)
  return parsed.success ? parsed.data.email.trim().toLowerCase() : undefined
}

async function checkAuthRateLimit(path: string, ip: string | null, email: string | undefined) {
  if (!serverConfig.rateLimiting.enabled) {
    return
  }
  const checks: [RateLimitConfig, string][] = []
  const ipConfig = rateLimits[path]
  if (ipConfig !== undefined && ip !== null && ip.length > 0) {
    checks.push([ipConfig, path === '/sign-in/email' ? `login:${ip}:${email ?? ''}` : `${ip}:${path}`])
  }
  const emailConfig = perEmailRateLimits[path]
  if (emailConfig !== undefined && email !== undefined && email.length > 0) {
    checks.push([emailConfig, `email:${email}`])
  }
  if (checks.length === 0) {
    return
  }
  const client = await getRateLimitClient()
  if (!client) {
    return
  }
  for (const [config, key] of checks) {
    const result = await client.checkRateLimit(config, key)
    if (!result.allowed) {
      if (path === '/sign-in/email') {
        logEvent({
          'event.name': 'user.login_failed',
          'user.email': email,
          'auth.failure_reason': 'rate_limited',
        })
      }
      throw new APIError('TOO_MANY_REQUESTS', {
        message: `Rate limit exceeded. Try again in ${result.resetInSeconds} seconds.`,
      })
    }
  }
}

function rejectSignUp(reason: string, message: string): never {
  logEvent({
    'event.name': 'user.signup',
    'auth.provider': 'credentials',
    'auth.failure_reason': reason,
  })
  throw new APIError('BAD_REQUEST', { message })
}

function checkSignUp(body: unknown) {
  if (serverConfig.auth.disableSignups) {
    logEvent({
      'event.name': 'user.signup',
      'auth.provider': 'credentials',
      'auth.failure_reason': 'signups_disabled',
    })
    throw new APIError('FORBIDDEN', {
      message: 'Signups are disabled in server config',
    })
  }

  const parsed = zSignUpBody.safeParse(body)
  if (!parsed.success) {
    rejectSignUp('invalid_input', parsed.error.issues[0]?.message ?? 'Invalid sign up request')
  }
}

function checkAllowedAuthPath(path: string) {
  if (!allowedAuthPaths.has(path)) {
    throw new APIError('NOT_FOUND')
  }

  if (serverConfig.auth.disablePasswordAuth && passwordAuthPaths.has(path)) {
    throw new APIError('FORBIDDEN', {
      message: 'Password authentication is currently disabled',
    })
  }

  if (readOnlyAuthPaths.has(path)) {
    return
  }
  const readOnlyError = getReadOnlyModeError(serverConfig)
  if (readOnlyError !== null && (serverConfig.degradedMode || !sessionAuthPaths.has(path))) {
    throw new APIError('FORBIDDEN', { message: readOnlyError })
  }
}

function logSignInFailure(path: string, body: unknown, returned: unknown) {
  if (path !== '/sign-in/email' || !isAPIError(returned)) {
    return
  }
  const failureReason =
    returned.body?.code === 'EMAIL_NOT_VERIFIED'
      ? 'email_not_verified'
      : returned.statusCode === 401
        ? 'invalid_credentials'
        : undefined
  if (failureReason) {
    logEvent({
      'event.name': 'user.login_failed',
      'user.email': getRequestEmail(body),
      'auth.failure_reason': failureReason,
    })
  }
}

function buildVerificationUrl(email: string, token: string, url: string) {
  const verificationUrl = new URL(`${serverConfig.publicUrl}/verify-email`)
  verificationUrl.searchParams.set('token', token)
  verificationUrl.searchParams.set('email', email)
  const redirectUrl = validateRedirectUrl(new URL(url).searchParams.get('callbackURL'))
  if (redirectUrl !== undefined && redirectUrl !== '/') {
    verificationUrl.searchParams.set('redirectUrl', redirectUrl)
  }
  return verificationUrl.toString()
}

function createOAuthConfig(): GenericOAuthConfig | null {
  const oauth = serverConfig.auth.oauth
  if (
    oauth.wellKnownUrl === undefined ||
    oauth.wellKnownUrl.length === 0 ||
    oauth.clientId === undefined ||
    oauth.clientId.length === 0
  ) {
    return null
  }

  return {
    providerId: customOauthProviderId,
    discoveryUrl: oauth.wellKnownUrl,
    clientId: oauth.clientId,
    clientSecret: oauth.clientSecret,
    scopes: oauth.scope.split(/\s+/).filter(Boolean),
    redirectURI: `${serverConfig.publicUrl}/api/auth/callback/${customOauthProviderId}`,
    pkce: true,
    tokenEndpointAuth:
      oauth.clientSecret !== undefined && oauth.clientSecret.length > 0
        ? { method: oauth.tokenEndpointAuthMethod }
        : { method: 'none' },
    disableSignUp: serverConfig.auth.disableSignups,
    // Keep legacy subject resolution order so pre-existing linked OAuth accounts stay matched
    accountSubject: ({ profile }) => String(profile.sub ?? profile.id ?? ''),
    mapProfileToUser(profile) {
      return {
        name: normalizeSafeDisplayName(typeof profile.name === 'string' ? profile.name : null),
        email: typeof profile.email === 'string' ? profile.email : undefined,
        image:
          typeof profile.picture === 'string'
            ? profile.picture
            : typeof profile.image === 'string'
              ? profile.image
              : undefined,
        emailVerified: profile.email_verified === true || profile.emailVerified === true,
      }
    },
  }
}

/** Returns configured OAuth login providers for frontend and /api/auth/providers */
export function getOAuthProviders(): OAuthProviderInfo[] {
  const oauthConfig = createOAuthConfig()
  return oauthConfig ? [{ id: customOauthProviderId, name: serverConfig.auth.oauth.name }] : []
}

/** Creates a Better Auth instance bound to the given Drizzle database */
export function createAuth(db: DB = defaultDb) {
  const oauthConfig = createOAuthConfig()

  return betterAuth({
    appName: 'LiteKeep',
    baseURL: serverConfig.publicUrl,
    secret: serverConfig.signingSecret(),
    trustedOrigins: getTrustedOrigins,
    telemetry: { enabled: false },
    advanced: {
      // Keep origin check enabled even under NODE_ENV=test so tests verify trusted origins
      disableOriginCheck: false,
    },
    rateLimit: { enabled: false },
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: {
        user: users,
        account: accounts,
        session: sessions,
        verificationToken: verificationTokens,
      },
    }),
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      disableSessionRefresh: serverConfig.degradedMode,
    },
    emailAndPassword: {
      enabled: !serverConfig.auth.disablePasswordAuth,
      disableSignUp: serverConfig.auth.disableSignups || serverConfig.auth.disablePasswordAuth,
      requireEmailVerification: serverConfig.auth.emailVerificationRequired,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      password: {
        hash: hashPassword,
        verify: async ({ hash, password }) => verifyPasswordHash(hash, password),
      },
      sendResetPassword: serverConfig.email.smtp
        ? async ({ user, token }) => {
            if (!(await hasPassword(db, user.id))) {
              return
            }
            const transporter = createEmailTransporter()
            if (!transporter) {
              return
            }
            const resetUrl = `${serverConfig.publicUrl}/reset-password?token=${encodeURIComponent(token)}`
            // Do not await delivery so unregistered emails do not create a timing oracle
            void sendPasswordResetEmail(transporter, user.email, user.name, resetUrl).catch(error => {
              logger.error('Failed to send password reset email:', error)
            })
          }
        : undefined,
    },
    emailVerification: {
      sendOnSignUp: serverConfig.auth.emailVerificationRequired,
      expiresIn: 24 * 60 * 60,
      sendVerificationEmail: serverConfig.email.smtp
        ? async ({ user, url, token }) => {
            const transporter = createEmailTransporter()
            if (!transporter) {
              return
            }
            void sendVerificationEmail(
              transporter,
              user.email,
              user.name,
              buildVerificationUrl(user.email, token, url),
            ).catch(error => {
              logger.error('Failed to send verification email:', error)
            })
          }
        : undefined,
    },
    user: {
      additionalFields: {
        role: {
          type: ['admin', 'user'],
          input: false,
          defaultValue: 'user',
        },
        bookmarkQuota: {
          type: 'number',
          required: false,
          input: false,
          returned: false,
        },
        storageQuota: {
          type: 'number',
          required: false,
          input: false,
          returned: false,
        },
        bookmarkClickAction: {
          type: ['open_original_link', 'expand_bookmark_preview'],
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        disableImplicitLinking: !serverConfig.auth.oauth.allowDangerousEmailAccountLinking,
        requireLocalEmailVerified: false,
        trustedProviders: serverConfig.auth.oauth.allowDangerousEmailAccountLinking ? [customOauthProviderId] : [],
      },
    },
    verification: { modelName: 'verificationToken' },
    databaseHooks: {
      user: {
        create: {
          before: async user => {
            assertWritesAllowed()
            return {
              data: {
                ...user,
                name: normalizeSafeDisplayName(user.name),
                role: (await isFirstUser(db)) ? 'admin' : 'user',
                bookmarkQuota: serverConfig.quotas.default.bookmarkLimit,
                storageQuota: serverConfig.quotas.default.assetSizeBytes,
                bookmarkClickAction: 'expand_bookmark_preview',
              },
            }
          },
          after: async (user, context) => {
            logEvent({
              'event.name': 'user.signup',
              'user.id': user.id,
              'auth.provider': context?.path === '/sign-up/email' ? 'credentials' : 'oauth',
            })
          },
        },
      },
      account: {
        create: {
          before: async () => {
            assertWritesAllowed()
          },
        },
      },
      session: {
        create: {
          after: async (session, context) => {
            logEvent({
              'event.name': 'user.login',
              'user.id': session.userId,
              'auth.provider': context?.path.startsWith('/callback/') ? 'oauth' : 'credentials',
            })
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async ctx => {
        checkAllowedAuthPath(ctx.path)
        await checkAuthRateLimit(ctx.path, getClientIp(ctx.headers), getRequestEmail(ctx.body))
        if (ctx.path === '/sign-up/email') {
          checkSignUp(ctx.body)
        }
      }),
      after: createAuthMiddleware(async ctx => {
        const returned = ctx.context.returned
        logSignInFailure(ctx.path, ctx.body, returned)
        if (ctx.path === '/change-password' && !isAPIError(returned)) {
          logEvent({ 'event.name': 'user.password_change' })
        }
      }),
    },
    onAPIError: {
      errorURL: '/signin',
    },
    plugins: oauthConfig ? [genericOAuth({ config: [oauthConfig] })] : [],
  })
}

let defaultAuthInstance: ReturnType<typeof createAuth> | undefined

/** Returns the lazily initialized default Better Auth instance */
export function getDefaultAuth(): ReturnType<typeof createAuth> {
  defaultAuthInstance ??= createAuth(defaultDb)
  return defaultAuthInstance
}
