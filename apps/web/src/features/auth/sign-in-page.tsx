import type { JSX } from '@solidjs/web'
import { KeyRound } from '@lucide/solid'
import { createEffect, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { ApiError, authApi } from '@/api'
import { Alert, Button, Input, PasswordInput, Separator } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, Navigate, useNavigate, useSearchParams } from '@/router'
import { useAuthSession, useClientConfig } from '@/session'
import { AuthLayout, sanitizeRedirectPath } from './auth-layout'
import { validateEmailField } from './validation'

export function SignInPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { isAuthenticated, refreshSession } = useAuthSession()
  const { config } = useClientConfig()

  const nextUrl = () => {
    const raw =
      typeof searchParams.next === 'string'
        ? searchParams.next
        : typeof searchParams.callbackUrl === 'string'
          ? searchParams.callbackUrl
          : null
    return sanitizeRedirectPath(raw)
  }

  const [email, setEmail] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)
  const [oauthPending, setOauthPending] = createSignal<string | null>(null)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [emailError, setEmailError] = createSignal<string | undefined>(undefined)
  const [passwordError, setPasswordError] = createSignal<string | undefined>(undefined)
  const [needsVerification, setNeedsVerification] = createSignal(false)

  createEffect(
    () => config().demoMode,
    demo => {
      if (demo?.email !== undefined && demo.password !== undefined && untrack(() => email().length === 0)) {
        setEmail(demo.email)
        setPassword(demo.password)
      }
    },
  )

  onSettled(() => {
    const cfg = config()
    const providers = cfg.oauthProviders ?? []
    const manual = searchParams.manual === '1'
    const hasAuthError = searchParams.error !== undefined
    if (!isAuthenticated() && cfg.auth.oauthAutoRedirect && providers.length === 1 && !manual && !hasAuthError) {
      const first = providers.at(0)
      if (first !== undefined) {
        void authApi.signInSocial(first.id, nextUrl())
      }
    }
  })

  function validate(): boolean {
    const nextEmailError = validateEmailField(email(), t)
    const nextPasswordError = password().length === 0 ? t('form_errors.required') : undefined
    setEmailError(nextEmailError)
    setPasswordError(nextPasswordError)
    return nextEmailError === undefined && nextPasswordError === undefined
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (submitting() || !validate()) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    setNeedsVerification(false)
    try {
      await authApi.signInEmail({
        email: email().trim(),
        password: password(),
      })
      await refreshSession()
      navigate(nextUrl(), { replace: true })
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'EMAIL_NOT_VERIFIED' || err.status === 403) {
          setNeedsVerification(true)
        }
        setErrorMessage(err.status === 401 ? t('auth.invalid_credentials') : err.message)
      } else {
        setErrorMessage(t('auth.something_went_wrong'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  async function handleOAuth(providerId: string): Promise<void> {
    setOauthPending(providerId)
    setErrorMessage(null)
    try {
      await authApi.signInSocial(providerId, nextUrl())
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('auth.something_went_wrong'))
      setOauthPending(null)
    }
  }

  const oauthProviders = () => config().oauthProviders ?? []

  return (
    <Show when={!isAuthenticated()} fallback={<Navigate to={nextUrl()} replace />}>
      <AuthLayout
        title={t('auth.welcome_back')}
        subtitle={t('auth.sign_in_subtitle')}
        footer={
          <Show when={!config().auth.disableSignups}>
            <span>
              {t('auth.no_account')}{' '}
              <A href="/signup" class="font-medium text-accent hover:underline underline-offset-4">
                {t('auth.sign_up')}
              </A>
            </span>
          </Show>
        }
      >
        <div class="space-y-4">
          <Show when={config().demoMode?.email !== undefined}>
            <Alert variant="info" title={t('auth.demo_banner')}>
              <span>{config().demoMode?.email}</span>
            </Alert>
          </Show>

          <Show when={typeof searchParams.error === 'string' ? searchParams.error : undefined}>
            {urlError => <Alert variant="danger">{urlError()}</Alert>}
          </Show>

          <Show when={errorMessage()}>
            {msg => (
              <Alert variant="danger">
                <div class="space-y-1">
                  <p>{msg()}</p>
                  <Show when={needsVerification()}>
                    <A
                      href={`/check-email?email=${encodeURIComponent(email().trim())}`}
                      class="inline-block text-xs font-semibold text-accent hover:underline"
                    >
                      {t('auth.resend_verification')}
                    </A>
                  </Show>
                </div>
              </Alert>
            )}
          </Show>

          <Show
            when={!config().auth.disablePasswordAuth}
            fallback={
              <Show when={oauthProviders().length === 0}>
                <Alert variant="warning">{t('auth.password_auth_disabled')}</Alert>
              </Show>
            }
          >
            <form onSubmit={event => void handleSubmit(event)} novalidate class="space-y-4">
              <Input
                label={t('common.email')}
                type="email"
                name="email"
                autocomplete="username"
                autocapitalize="none"
                spellcheck={false}
                placeholder={t('auth.email_placeholder')}
                value={email()}
                error={emailError()}
                onInput={event => setEmail(event.currentTarget.value)}
              />

              <div class="space-y-1.5">
                <PasswordInput
                  label={t('common.password')}
                  name="password"
                  autocomplete="current-password"
                  value={password()}
                  error={passwordError()}
                  onInput={event => setPassword(event.currentTarget.value)}
                />
                <div class="flex justify-end">
                  <A
                    href="/forgot-password"
                    class="text-xs font-medium text-text-muted hover:text-accent hover:underline underline-offset-4"
                  >
                    {t('auth.forgot_password')}
                  </A>
                </div>
              </div>

              <Button type="submit" fullWidth loading={submitting()}>
                {submitting() ? t('auth.signing_in') : t('auth.sign_in')}
              </Button>
            </form>
          </Show>

          <Show when={oauthProviders().length > 0}>
            <Show when={!config().auth.disablePasswordAuth}>
              <div class="relative flex items-center gap-3 py-1">
                <Separator class="flex-1" />
                <span class="text-xs text-text-subtle">{t('auth.or_continue_with')}</span>
                <Separator class="flex-1" />
              </div>
            </Show>
            <div class="space-y-2">
              <For each={oauthProviders()}>
                {provider => (
                  <Button
                    variant="outline"
                    fullWidth
                    loading={oauthPending() === provider.id}
                    onClick={() => void handleOAuth(provider.id)}
                  >
                    <KeyRound class="h-4 w-4" aria-hidden="true" />
                    <span>{t('auth.oauth_sign_in', { provider: provider.name })}</span>
                  </Button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </AuthLayout>
    </Show>
  )
}
