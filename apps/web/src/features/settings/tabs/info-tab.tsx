import type { JSX } from '@solidjs/web'
import { KeyRound, Trash2, Upload } from '@lucide/solid'
import { createEffect, createSignal, Show } from 'solid-js'
import { assetsApi, authApi, usersApi } from '@/api'
import {
  Alert,
  Avatar,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PasswordInput,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useNavigate } from '@/router'
import { useAuthSession } from '@/session'
import { SettingsSection, showErrorToast } from '../components/settings-section'

/**
 * Profile avatar, display name, password rotation, and account deletion tab
 */
export function InfoTab(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user, refreshSession, signOut } = useAuthSession()

  const [name, setName] = createSignal('')
  const [savingName, setSavingName] = createSignal(false)
  const [uploadingAvatar, setUploadingAvatar] = createSignal(false)
  const [removeAvatarOpen, setRemoveAvatarOpen] = createSignal(false)

  const [currentPassword, setCurrentPassword] = createSignal('')
  const [newPassword, setNewPassword] = createSignal('')
  const [confirmPassword, setConfirmPassword] = createSignal('')
  const [passwordError, setPasswordError] = createSignal<string | null>(null)
  const [savingPassword, setSavingPassword] = createSignal(false)

  const [deleteDialogOpen, setDeleteDialogOpen] = createSignal(false)
  const [deletePassword, setDeletePassword] = createSignal('')
  const [deletingAccount, setDeletingAccount] = createSignal(false)

  let avatarInputRef: HTMLInputElement | undefined

  createEffect(
    () => user()?.name ?? '',
    serverName => {
      setName(serverName)
    },
  )

  const avatarSrc = () => {
    const img = user()?.image
    if (img === undefined || img === null || img.length === 0) {
      return null
    }
    return img.startsWith('/') || img.startsWith('http') ? img : assetsApi.contentUrl(img)
  }

  async function handleSaveName(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const trimmed = name().trim()
    if (trimmed.length === 0 || savingName()) {
      return
    }
    setSavingName(true)
    try {
      await usersApi.updateProfile(trimmed)
      await refreshSession()
      pushToast({ title: t('settings.saved'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    } finally {
      setSavingName(false)
    }
  }

  async function handleAvatarUpload(file: File): Promise<void> {
    setUploadingAvatar(true)
    try {
      const uploaded = await assetsApi.upload(file)
      await usersApi.updateAvatar(uploaded.assetId)
      await refreshSession()
      pushToast({ title: t('settings.info.avatar.updated'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    } finally {
      setUploadingAvatar(false)
    }
  }

  async function handleRemoveAvatar(): Promise<void> {
    try {
      await usersApi.updateAvatar(null)
      await refreshSession()
      pushToast({ title: t('settings.info.avatar.removed'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    }
  }

  async function handleChangePassword(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    setPasswordError(null)
    if (newPassword().length < 8) {
      setPasswordError(t('settings.info.password_hint_other', { count: 8 }))
      return
    }
    if (newPassword() !== confirmPassword()) {
      setPasswordError(t('form_errors.passwords_do_not_match'))
      return
    }
    setSavingPassword(true)
    try {
      await authApi.changePassword({
        currentPassword: currentPassword(),
        newPassword: newPassword(),
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      pushToast({ title: t('settings.saved'), variant: 'success' })
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : t('settings.info.current_password_incorrect'))
    } finally {
      setSavingPassword(false)
    }
  }

  async function handleDeleteAccount(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const isLocal = user()?.localUser === true
    if (isLocal && deletePassword().length === 0) {
      pushToast({ title: t('settings.info.delete_account.password_required'), variant: 'error' })
      return
    }
    setDeletingAccount(true)
    try {
      await usersApi.deleteAccount(isLocal ? deletePassword() : undefined)
      await signOut()
      pushToast({ title: t('settings.info.delete_account.deleted'), variant: 'success' })
      navigate('/signin', { replace: true })
    } catch (error) {
      showErrorToast(t('settings.info.delete_account.failed'), error)
    } finally {
      setDeletingAccount(false)
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection title={t('settings.info.avatar.title')} description={t('settings.info.avatar.description')}>
        <div class="flex flex-wrap items-center gap-4">
          <Avatar src={avatarSrc()} name={user()?.name ?? user()?.email} size="lg" />
          <input
            ref={el => {
              avatarInputRef = el
            }}
            type="file"
            accept="image/*"
            class="hidden"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              if (file !== undefined) {
                void handleAvatarUpload(file)
              }
              event.currentTarget.value = ''
            }}
          />
          <Button variant="outline" size="sm" loading={uploadingAvatar()} onClick={() => avatarInputRef?.click()}>
            <Upload class="h-4 w-4" aria-hidden="true" />
            {avatarSrc() !== null ? t('settings.info.avatar.change') : t('settings.info.avatar.upload')}
          </Button>
          <Show when={avatarSrc() !== null}>
            <Button variant="ghost" size="sm" onClick={() => setRemoveAvatarOpen(true)}>
              {t('settings.info.avatar.remove')}
            </Button>
          </Show>
        </div>
      </SettingsSection>

      <SettingsSection title={t('settings.info.basic_details')} description={t('settings.info.page_description')}>
        <Show when={user()?.localUser === false}>
          <Alert variant="info">{t('settings.info.details_locked_oauth')}</Alert>
        </Show>

        <form onSubmit={event => void handleSaveName(event)} class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('common.name')}
              hint={t('settings.info.name_description')}
              value={name()}
              onInput={event => setName(event.currentTarget.value)}
              disabled={user()?.localUser === false}
              required
            />
            <Input label={t('common.email')} value={user()?.email ?? ''} disabled />
          </div>
          <Show when={user()?.localUser !== false}>
            <div class="flex justify-end">
              <Button type="submit" loading={savingName()}>
                {t('actions.save')}
              </Button>
            </div>
          </Show>
        </form>
      </SettingsSection>

      <Show when={user()?.localUser !== false}>
        <SettingsSection id="security" title={t('settings.info.change_password')}>
          <form onSubmit={event => void handleChangePassword(event)} class="space-y-4">
            <Show when={passwordError()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>
            <PasswordInput
              label={t('settings.info.current_password')}
              autocomplete="current-password"
              value={currentPassword()}
              onInput={event => setCurrentPassword(event.currentTarget.value)}
              required
            />
            <div class="grid gap-4 sm:grid-cols-2">
              <PasswordInput
                label={t('settings.info.new_password')}
                autocomplete="new-password"
                value={newPassword()}
                onInput={event => setNewPassword(event.currentTarget.value)}
                required
              />
              <PasswordInput
                label={t('settings.info.confirm_new_password')}
                autocomplete="new-password"
                value={confirmPassword()}
                onInput={event => setConfirmPassword(event.currentTarget.value)}
                required
              />
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex items-center gap-1.5 text-xs text-text-muted">
                <KeyRound class="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.info.password_hint_other', { count: 8 })}
              </span>
              <Button type="submit" loading={savingPassword()}>
                {t('settings.info.change_password')}
              </Button>
            </div>
          </form>
        </SettingsSection>
      </Show>

      <SettingsSection
        danger
        title={t('settings.info.delete_account.title')}
        description={t('settings.info.delete_account.description')}
      >
        <Alert variant="danger" title={t('settings.info.delete_account.irreversible')}>
          {t('settings.info.delete_account.irreversible_description')}
        </Alert>
        <div class="flex justify-end">
          <Button variant="danger" onClick={() => setDeleteDialogOpen(true)}>
            <Trash2 class="h-4 w-4" aria-hidden="true" />
            {t('settings.delete_account.delete_account')}
          </Button>
        </div>
      </SettingsSection>

      <ConfirmDialog
        open={removeAvatarOpen()}
        onOpenChange={setRemoveAvatarOpen}
        title={t('settings.info.avatar.remove_confirm_title')}
        description={t('settings.info.avatar.remove_confirm_description')}
        confirmLabel={t('settings.info.avatar.remove')}
        destructive
        onConfirm={handleRemoveAvatar}
      />

      <Dialog open={deleteDialogOpen()} onOpenChange={setDeleteDialogOpen}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('settings.info.delete_account.dialog_title')}</DialogTitle>
            <DialogDescription>{t('settings.info.delete_account.irreversible_description')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={event => void handleDeleteAccount(event)} class="mt-4 space-y-4">
            <Show when={user()?.localUser === true}>
              <PasswordInput
                label={t('settings.info.delete_account.confirm_password')}
                placeholder={t('settings.info.delete_account.password_placeholder')}
                value={deletePassword()}
                onInput={event => setDeletePassword(event.currentTarget.value)}
                required
              />
            </Show>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={deletingAccount()}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" variant="danger" loading={deletingAccount()}>
                {t('settings.delete_account.delete_account')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
