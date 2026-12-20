import type { JSX } from '@solidjs/web'
import { createSignal, onSettled, Show } from 'solid-js'
import { authApi } from '@/api'
import { ActionButton, Alert, Spinner, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, useNavigate, useSearchParams } from '@/router'
import { AuthLayout } from './auth-layout'

export function CheckEmailPage(): JSX.Element {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const email = () => (typeof searchParams.email === 'string' ? searchParams.email : '')

  async function handleResend(): Promise<void> {
    if (email().length === 0) {
      return
    }
    try {
      await authApi.sendVerificationEmail(email(), '/verify-email')
      toast.success(t('auth.verification_resent'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('auth.something_went_wrong'))
    }
  }

  return (
    <AuthLayout
      title={t('auth.check_email_title')}
      footer={
        <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
          {t('auth.back_to_sign_in')}
        </A>
      }
    >
      <div class="space-y-4">
        <Alert variant="info">
          <Show when={email().length > 0} fallback={<span>{t('auth.check_email_generic')}</span>}>
            <span>{t('auth.check_email_description', { email: email() })}</span>
          </Show>
        </Alert>
        <Show when={email().length > 0}>
          <ActionButton variant="outline" fullWidth onClick={handleResend}>
            {t('auth.resend_verification')}
          </ActionButton>
        </Show>
      </div>
    </AuthLayout>
  )
}

export function VerifyEmailPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [status, setStatus] = createSignal<'pending' | 'success' | 'error'>('pending')
  const [errorText, setErrorText] = createSignal<string | null>(null)
  let redirectTimer: ReturnType<typeof setTimeout> | undefined

  onSettled(() => {
    const token = typeof searchParams.token === 'string' ? searchParams.token : ''
    if (token.length === 0) {
      setStatus('error')
      setErrorText(t('auth.verify_email_failed'))
      return
    }

    void authApi
      .verifyEmail(token)
      .then(() => {
        setStatus('success')
        redirectTimer = setTimeout(() => {
          navigate('/signin', { replace: true })
        }, 1600)
      })
      .catch((err: unknown) => {
        setStatus('error')
        setErrorText(err instanceof Error ? err.message : t('auth.verify_email_failed'))
      })

    return () => {
      if (redirectTimer !== undefined) {
        clearTimeout(redirectTimer)
      }
    }
  })

  return (
    <AuthLayout
      title={t('auth.verify_email_title')}
      footer={
        <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
          {t('auth.back_to_sign_in')}
        </A>
      }
    >
      <Show when={status() === 'pending'}>
        <div class="flex items-center justify-center gap-2.5 py-4 text-sm text-text-muted">
          <Spinner size="sm" />
          <span>{t('auth.verify_email_pending')}</span>
        </div>
      </Show>
      <Show when={status() === 'success'}>
        <Alert variant="success">{t('auth.verify_email_success')}</Alert>
      </Show>
      <Show when={status() === 'error'}>
        <Alert variant="danger">{errorText() ?? t('auth.verify_email_failed')}</Alert>
      </Show>
    </AuthLayout>
  )
}
