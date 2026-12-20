import type { JSX } from '@solidjs/web'
import { PASSWORD_MIN_LENGTH } from '@liteuni/litekeep-shared/constants'
import { createSignal, Show } from 'solid-js'
import { authApi } from '@/api'
import { Alert, Button, PasswordInput } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, useSearchParams } from '@/router'
import { AuthLayout } from './auth-layout'
import { validateNewPasswordField, validatePasswordConfirmation } from './validation'

export function ResetPasswordPage(): JSX.Element {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const token = () => (typeof searchParams.token === 'string' ? searchParams.token : '')

  const [newPassword, setNewPassword] = createSignal('')
  const [confirmPassword, setConfirmPassword] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)
  const [completed, setCompleted] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [passwordError, setPasswordError] = createSignal<string | undefined>(undefined)
  const [confirmError, setConfirmError] = createSignal<string | undefined>(undefined)

  function validate(): boolean {
    const nextPasswordErr = validateNewPasswordField(newPassword(), t)
    const nextConfirmErr = validatePasswordConfirmation(newPassword(), confirmPassword(), t)
    setPasswordError(nextPasswordErr)
    setConfirmError(nextConfirmErr)
    return nextPasswordErr === undefined && nextConfirmErr === undefined
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (submitting() || token().length === 0 || !validate()) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    try {
      await authApi.resetPassword(newPassword(), token())
      setCompleted(true)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('auth.something_went_wrong'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title={t('auth.reset_password_title')}
      subtitle={t('auth.reset_password_subtitle')}
      footer={
        <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
          {t('auth.back_to_sign_in')}
        </A>
      }
    >
      <Show when={token().length > 0} fallback={<Alert variant="danger">{t('auth.invalid_reset_token')}</Alert>}>
        <Show
          when={!completed()}
          fallback={
            <div class="space-y-4">
              <Alert variant="success">{t('auth.reset_password_success')}</Alert>
              <A href="/signin" class="block">
                <Button fullWidth>{t('auth.sign_in')}</Button>
              </A>
            </div>
          }
        >
          <form onSubmit={event => void handleSubmit(event)} novalidate class="space-y-4">
            <Show when={errorMessage()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>
            <PasswordInput
              label={t('settings.info.new_password')}
              name="newPassword"
              autocomplete="new-password"
              hint={t('settings.info.password_hint', { count: PASSWORD_MIN_LENGTH })}
              value={newPassword()}
              error={passwordError()}
              onInput={event => setNewPassword(event.currentTarget.value)}
            />
            <PasswordInput
              label={t('settings.info.confirm_new_password')}
              name="confirmPassword"
              autocomplete="new-password"
              value={confirmPassword()}
              error={confirmError()}
              onInput={event => setConfirmPassword(event.currentTarget.value)}
            />
            <Button type="submit" fullWidth loading={submitting()}>
              {t('settings.info.change_password')}
            </Button>
          </form>
        </Show>
      </Show>
    </AuthLayout>
  )
}
