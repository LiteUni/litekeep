import type { JSX } from '@solidjs/web'
import { PASSWORD_MIN_LENGTH } from '@liteuni/litekeep-shared/constants'
import { createSignal, Show } from 'solid-js'
import { ApiError, authApi } from '@/api'
import { Alert, Button, Input, PasswordInput } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, Navigate, useNavigate } from '@/router'
import { useAuthSession, useClientConfig } from '@/session'
import { AuthLayout } from './auth-layout'
import { validateEmailField, validateNewPasswordField, validatePasswordConfirmation } from './validation'

export function SignUpPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAuthenticated, refreshSession } = useAuthSession()
  const { config } = useClientConfig()

  const [name, setName] = createSignal('')
  const [email, setEmail] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [confirmPassword, setConfirmPassword] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [fieldErrors, setFieldErrors] = createSignal<{
    name?: string
    email?: string
    password?: string
    confirmPassword?: string
  }>({})

  function validate(): boolean {
    const errors: {
      name?: string
      email?: string
      password?: string
      confirmPassword?: string
    } = {}
    if (name().trim().length === 0) {
      errors.name = t('form_errors.required')
    }
    const emailErr = validateEmailField(email(), t)
    if (emailErr !== undefined) {
      errors.email = emailErr
    }
    const passwordErr = validateNewPasswordField(password(), t)
    if (passwordErr !== undefined) {
      errors.password = passwordErr
    }
    const confirmErr = validatePasswordConfirmation(password(), confirmPassword(), t)
    if (confirmErr !== undefined) {
      errors.confirmPassword = confirmErr
    }
    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (submitting() || !validate()) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const cleanEmail = email().trim()
      const res = await authApi.signUpEmail({
        name: name().trim(),
        email: cleanEmail,
        password: password(),
        callbackURL: '/verify-email',
      })
      if (res.token !== null && res.token !== undefined && res.token.length > 0) {
        await refreshSession()
        navigate('/dashboard', { replace: true })
        return
      }
      navigate(`/check-email?email=${encodeURIComponent(cleanEmail)}`, { replace: true })
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : t('auth.something_went_wrong'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Show when={!isAuthenticated()} fallback={<Navigate to="/dashboard" replace />}>
      <AuthLayout
        title={t('auth.create_account_title')}
        subtitle={t('auth.create_account_subtitle')}
        footer={
          <span>
            {t('auth.has_account')}{' '}
            <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
              {t('auth.sign_in')}
            </A>
          </span>
        }
      >
        <Show
          when={!config().auth.disableSignups}
          fallback={<Alert variant="warning">{t('auth.sign_ups_disabled')}</Alert>}
        >
          <div class="space-y-4">
            <Show when={errorMessage()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>

            <form onSubmit={event => void handleSubmit(event)} novalidate class="space-y-4">
              <Input
                label={t('common.name')}
                type="text"
                name="name"
                autocomplete="name"
                placeholder={t('auth.name_placeholder')}
                value={name()}
                error={fieldErrors().name}
                onInput={event => setName(event.currentTarget.value)}
              />

              <Input
                label={t('common.email')}
                type="email"
                name="email"
                autocomplete="email"
                autocapitalize="none"
                spellcheck={false}
                placeholder={t('auth.email_placeholder')}
                value={email()}
                error={fieldErrors().email}
                onInput={event => setEmail(event.currentTarget.value)}
              />

              <PasswordInput
                label={t('common.password')}
                name="password"
                autocomplete="new-password"
                hint={t('settings.info.password_hint', { count: PASSWORD_MIN_LENGTH })}
                value={password()}
                error={fieldErrors().password}
                onInput={event => setPassword(event.currentTarget.value)}
              />

              <PasswordInput
                label={t('auth.confirm_password')}
                name="confirmPassword"
                autocomplete="new-password"
                value={confirmPassword()}
                error={fieldErrors().confirmPassword}
                onInput={event => setConfirmPassword(event.currentTarget.value)}
              />

              <Button type="submit" fullWidth loading={submitting()}>
                {submitting() ? t('auth.creating_account') : t('auth.sign_up')}
              </Button>
            </form>
          </div>
        </Show>
      </AuthLayout>
    </Show>
  )
}
