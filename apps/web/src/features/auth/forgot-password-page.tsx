import type { JSX } from '@solidjs/web'
import { createSignal, Show } from 'solid-js'
import { authApi } from '@/api'
import { Alert, Button, Input } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A } from '@/router'
import { AuthLayout } from './auth-layout'
import { validateEmailField } from './validation'

export function ForgotPasswordPage(): JSX.Element {
  const { t } = useTranslation()
  const [email, setEmail] = createSignal('')
  const [emailError, setEmailError] = createSignal<string | undefined>(undefined)
  const [submitting, setSubmitting] = createSignal(false)
  const [submitted, setSubmitted] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const nextError = validateEmailField(email(), t)
    if (nextError !== undefined) {
      setEmailError(nextError)
      return
    }
    const clean = email().trim()
    setEmailError(undefined)
    setErrorMessage(null)
    setSubmitting(true)
    try {
      await authApi.requestPasswordReset(clean, '/reset-password')
      setSubmitted(true)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('auth.something_went_wrong'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title={t('auth.forgot_password_title')}
      subtitle={t('auth.forgot_password_subtitle')}
      footer={
        <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
          {t('auth.back_to_sign_in')}
        </A>
      }
    >
      <Show when={!submitted()} fallback={<Alert variant="success">{t('auth.reset_link_sent')}</Alert>}>
        <form onSubmit={event => void handleSubmit(event)} novalidate class="space-y-4">
          <Show when={errorMessage()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>
          <Input
            label={t('common.email')}
            type="email"
            name="email"
            autocomplete="email"
            autocapitalize="none"
            spellcheck={false}
            placeholder={t('auth.email_placeholder')}
            value={email()}
            error={emailError()}
            onInput={event => setEmail(event.currentTarget.value)}
          />
          <Button type="submit" fullWidth loading={submitting()}>
            {t('auth.send_reset_link')}
          </Button>
        </form>
      </Show>
    </AuthLayout>
  )
}
