import type { JSX } from '@solidjs/web'
import { PASSWORD_MIN_LENGTH } from '@liteuni/litekeep-shared/constants'
import { createSignal, Show } from 'solid-js'
import { ApiError, authApi, createQuery, invitesApi } from '@/api'
import { Alert, Button, Input, PasswordInput, Spinner } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, useNavigate, useParams } from '@/router'
import { useAuthSession } from '@/session'
import { AuthLayout } from './auth-layout'
import { validateNewPasswordField, validatePasswordConfirmation } from './validation'

export function InviteAcceptPage(): JSX.Element {
  const { t } = useTranslation()
  const params = useParams<{ token: string }>()
  const navigate = useNavigate()
  const { refreshSession } = useAuthSession()

  const token = () => params.token ?? ''
  const inviteQuery = createQuery({
    key: () => ['invites', token()] as const,
    enabled: () => token().length > 0,
    fetcher: async () => invitesApi.inspect(token()),
  })

  const [name, setName] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [confirmPassword, setConfirmPassword] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | null>(null)
  const [nameError, setNameError] = createSignal<string | undefined>(undefined)
  const [passwordError, setPasswordError] = createSignal<string | undefined>(undefined)
  const [confirmError, setConfirmError] = createSignal<string | undefined>(undefined)

  function validate(): boolean {
    const nextNameErr = name().trim().length === 0 ? t('form_errors.required') : undefined
    const nextPasswordErr = validateNewPasswordField(password(), t)
    const nextConfirmErr = validatePasswordConfirmation(password(), confirmPassword(), t)
    setNameError(nextNameErr)
    setPasswordError(nextPasswordErr)
    setConfirmError(nextConfirmErr)
    return nextNameErr === undefined && nextPasswordErr === undefined && nextConfirmErr === undefined
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (submitting() || !validate()) {
      return
    }
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const accepted = await invitesApi.accept(token(), {
        name: name().trim(),
        password: password(),
      })
      try {
        await authApi.signInEmail({ email: accepted.email, password: password() })
        await refreshSession()
        navigate('/dashboard', { replace: true })
      } catch {
        navigate('/signin', { replace: true })
      }
    } catch (err) {
      setErrorMessage(err instanceof ApiError ? err.message : t('auth.something_went_wrong'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      title={t('auth.invite_title')}
      subtitle={
        inviteQuery.data()?.email !== undefined
          ? t('auth.invite_subtitle', { email: inviteQuery.data()?.email })
          : undefined
      }
      footer={
        <A href="/signin" class="font-medium text-accent hover:underline underline-offset-4">
          {t('auth.back_to_sign_in')}
        </A>
      }
    >
      <Show
        when={!inviteQuery.isLoading()}
        fallback={
          <div class="flex justify-center py-6">
            <Spinner size="md" />
          </div>
        }
      >
        <Show
          when={
            inviteQuery.error() === undefined &&
            inviteQuery.data() !== undefined &&
            inviteQuery.data()?.expired === false
          }
          fallback={<Alert variant="danger">{t('auth.invite_invalid')}</Alert>}
        >
          <form onSubmit={event => void handleSubmit(event)} novalidate class="space-y-4">
            <Show when={errorMessage()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>

            <Input label={t('common.email')} type="email" value={inviteQuery.data()?.email ?? ''} disabled />

            <Input
              label={t('common.name')}
              type="text"
              name="name"
              autocomplete="name"
              placeholder={t('auth.name_placeholder')}
              value={name()}
              error={nameError()}
              onInput={event => setName(event.currentTarget.value)}
            />

            <PasswordInput
              label={t('common.password')}
              name="password"
              autocomplete="new-password"
              hint={t('settings.info.password_hint', { count: PASSWORD_MIN_LENGTH })}
              value={password()}
              error={passwordError()}
              onInput={event => setPassword(event.currentTarget.value)}
            />

            <PasswordInput
              label={t('auth.confirm_password')}
              name="confirmPassword"
              autocomplete="new-password"
              value={confirmPassword()}
              error={confirmError()}
              onInput={event => setConfirmPassword(event.currentTarget.value)}
            />

            <Button type="submit" fullWidth loading={submitting()}>
              {submitting() ? t('auth.accepting_invite') : t('auth.accept_invite')}
            </Button>
          </form>
        </Show>
      </Show>
    </AuthLayout>
  )
}
