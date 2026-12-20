import type { JSX } from '@solidjs/web'
import { onSettled } from 'solid-js'
import { Spinner } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useNavigate } from '@/router'
import { useAuthSession } from '@/session'
import { AuthLayout } from './auth-layout'

export function LogoutPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { signOut } = useAuthSession()

  onSettled(() => {
    void signOut().finally(() => {
      navigate('/signin', { replace: true })
    })
  })

  return (
    <AuthLayout title={t('auth.signing_out')}>
      <div class="flex justify-center py-6">
        <Spinner size="md" />
      </div>
    </AuthLayout>
  )
}
