import type { ZAdminCreateUserInput, ZAdminUpdateUserInput, ZAdminUser } from '@/api'
import type { JSX } from '@solidjs/web'
import { Mail, Pencil, Plus, RotateCw, Send, Shield, Trash2, Users } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { adminApi, createMutation, createQuery, invitesApi } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  PasswordInput,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatBytes, formatShortDate } from '@/lib/format'
import { useAuthSession } from '@/session'
import { SettingsSection, showErrorToast, showSuccessToast } from '../../settings/components/settings-section'

interface UserStatsEntry {
  numBookmarks: number
  assetSizes: number
}

/**
 * Admin user management, quota editing, password resets, over-quota purge, and invites
 */
export function UsersTab(): JSX.Element {
  const { t } = useTranslation()
  const { user: currentUser } = useAuthSession()

  const usersQuery = createQuery({
    key: ['admin', 'users'] as const,
    fetcher: async () => adminApi.users(),
  })

  const statsQuery = createQuery({
    key: ['admin', 'user-stats'] as const,
    fetcher: async () => adminApi.userStats(),
  })

  const invitesQuery = createQuery({
    key: ['admin', 'invites'] as const,
    fetcher: async () => invitesApi.list(),
  })

  const [search, setSearch] = createSignal('')
  const [createUserOpen, setCreateUserOpen] = createSignal(false)
  const [newName, setNewName] = createSignal('')
  const [newEmail, setNewEmail] = createSignal('')
  const [newRole, setNewRole] = createSignal<'user' | 'admin'>('user')
  const [newPassword, setNewPassword] = createSignal('')
  const [newPasswordConfirm, setNewPasswordConfirm] = createSignal('')

  const [editTarget, setEditTarget] = createSignal<ZAdminUser | null>(null)
  const [editRole, setEditRole] = createSignal<'user' | 'admin'>('user')
  const [editBookmarkQuota, setEditBookmarkQuota] = createSignal('')
  const [editStorageQuota, setEditStorageQuota] = createSignal('')

  const [resetTarget, setResetTarget] = createSignal<ZAdminUser | null>(null)
  const [resetPassword, setResetPassword] = createSignal('')
  const [resetPasswordConfirm, setResetPasswordConfirm] = createSignal('')

  const [purgeTarget, setPurgeTarget] = createSignal<ZAdminUser | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<ZAdminUser | null>(null)

  const [inviteOpen, setInviteOpen] = createSignal(false)
  const [inviteEmail, setInviteEmail] = createSignal('')
  const [revokeInviteId, setRevokeInviteId] = createSignal<string | null>(null)

  const createUserMutation = createMutation({
    mutationFn: async (body: ZAdminCreateUserInput) => adminApi.createUser(body),
    invalidateKeys: [
      ['admin', 'users'],
      ['admin', 'user-stats'],
    ],
    onSuccess: () => {
      setCreateUserOpen(false)
      setNewName('')
      setNewEmail('')
      setNewPassword('')
      setNewPasswordConfirm('')
      pushToast({ title: 'User created', variant: 'success' })
    },
    onError: error => showErrorToast('Failed to create user', error),
  })

  const updateUserMutation = createMutation({
    mutationFn: async (input: { userId: string; body: ZAdminUpdateUserInput }) =>
      adminApi.updateUser(input.userId, input.body),
    invalidateKeys: [['admin', 'users']],
    onSuccess: () => {
      setEditTarget(null)
      pushToast({ title: 'User updated', variant: 'success' })
    },
    onError: error => showErrorToast('Failed to update user', error),
  })

  const resetPasswordMutation = createMutation({
    mutationFn: async (input: { userId: string; newPassword: string; newPasswordConfirm: string }) =>
      adminApi.resetUserPassword(input.userId, input.newPassword, input.newPasswordConfirm),
    onSuccess: () => {
      setResetTarget(null)
      setResetPassword('')
      setResetPasswordConfirm('')
      pushToast({ title: 'Password reset', variant: 'success' })
    },
    onError: error => showErrorToast('Failed to reset password', error),
  })

  const deleteUserMutation = createMutation({
    mutationFn: async (userId: string) => adminApi.deleteUser(userId),
    invalidateKeys: [
      ['admin', 'users'],
      ['admin', 'user-stats'],
    ],
    onSuccess: () => showSuccessToast('User deleted'),
    onError: error => showErrorToast('Failed to delete user', error),
  })

  const createInviteMutation = createMutation({
    mutationFn: async (email: string) => invitesApi.create(email),
    invalidateKeys: [['admin', 'invites']],
    onSuccess: () => {
      setInviteOpen(false)
      setInviteEmail('')
      showSuccessToast('Invitation sent')
    },
    onError: error => showErrorToast('Failed to send invitation', error),
  })

  const revokeInviteMutation = createMutation({
    mutationFn: async (inviteId: string) => invitesApi.remove(inviteId),
    invalidateKeys: [['admin', 'invites']],
    onSuccess: () => showSuccessToast('Invitation revoked'),
    onError: error => showErrorToast('Failed to revoke invitation', error),
  })

  const handleResendInvite = async (inviteId: string): Promise<void> => {
    try {
      await invitesApi.resend(inviteId)
      showSuccessToast('Invitation resent')
    } catch (error) {
      showErrorToast('Failed to resend invite', error)
    }
  }

  const makeResendInviteHandler =
    (inviteId: string): (() => Promise<void>) =>
    async () =>
      handleResendInvite(inviteId)

  const handleConfirmPurge = async (): Promise<void> => {
    const target = purgeTarget()
    if (target) {
      await adminApi.purgeOverQuota(target.id, false)
      await statsQuery.refetch()
      showSuccessToast('Over-quota purge completed')
    }
  }

  const handleConfirmDeleteUser = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteUserMutation.mutateAsync(target.id)
    }
  }

  const revokeInviteEmail = () => invitesQuery.data()?.invites.find(inv => inv.id === revokeInviteId())?.email ?? ''

  const handleConfirmRevokeInvite = async (): Promise<void> => {
    const id = revokeInviteId()
    if (id !== null) {
      await revokeInviteMutation.mutateAsync(id)
    }
  }

  const statsMap = () => (statsQuery.data() ?? {}) as Record<string, UserStatsEntry | undefined>

  const filteredUsers = createMemo(() => {
    const query = search().trim().toLowerCase()
    const list = usersQuery.data()?.users ?? []
    if (query.length === 0) return list
    return list.filter(u => u.name.toLowerCase().includes(query) || u.email.toLowerCase().includes(query))
  })

  function openEditDialog(user: ZAdminUser): void {
    setEditTarget(user)
    setEditRole(user.role ?? 'user')
    setEditBookmarkQuota(user.bookmarkQuota !== null ? String(user.bookmarkQuota) : '')
    setEditStorageQuota(user.storageQuota !== null ? String(user.storageQuota) : '')
  }

  function handleCreateUser(event: SubmitEvent): void {
    event.preventDefault()
    createUserMutation.mutate({
      name: newName().trim(),
      email: newEmail().trim(),
      role: newRole(),
      password: newPassword(),
      confirmPassword: newPasswordConfirm(),
    })
  }

  function handleEditSubmit(event: SubmitEvent): void {
    event.preventDefault()
    const target = editTarget()
    if (!target) return
    const bmQuota = editBookmarkQuota().trim()
    const stQuota = editStorageQuota().trim()
    updateUserMutation.mutate({
      userId: target.id,
      body: {
        role: editRole(),
        bookmarkQuota: bmQuota === '' ? null : Number(bmQuota),
        storageQuota: stQuota === '' ? null : Number(stQuota),
      },
    })
  }

  function handleResetPassword(event: SubmitEvent): void {
    event.preventDefault()
    const target = resetTarget()
    if (!target) return
    resetPasswordMutation.mutate({
      userId: target.id,
      newPassword: resetPassword(),
      newPasswordConfirm: resetPasswordConfirm(),
    })
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('admin.users_list.users_list')}
        actions={
          <div class="flex flex-wrap items-center gap-2">
            <Input
              aria-label={t('common.search')}
              placeholder={t('common.search')}
              value={search()}
              onInput={event => setSearch(event.currentTarget.value)}
              class="w-48"
            />
            <Button size="sm" onClick={() => setCreateUserOpen(true)}>
              <Plus class="h-4 w-4" aria-hidden="true" />
              {t('admin.users_list.create_user')}
            </Button>
          </div>
        }
      >
        <Show when={!usersQuery.isLoading()} fallback={<Skeleton class="h-40 rounded-[var(--radius-lg)]" />}>
          <Show
            when={filteredUsers().length > 0}
            fallback={<EmptyState icon={<Users class="h-5 w-5" aria-hidden="true" />} title="No users found" />}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.name')}</TableHead>
                  <TableHead>{t('common.role')}</TableHead>
                  <TableHead>{t('admin.users_list.num_bookmarks')}</TableHead>
                  <TableHead>{t('admin.users_list.asset_sizes')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={filteredUsers()}>
                  {u => {
                    const usage = () => statsMap()[u.id]
                    const isSelf = () => currentUser()?.id === u.id
                    return (
                      <TableRow>
                        <TableCell>
                          <p class="font-medium text-text">{u.name}</p>
                          <p class="text-xs text-text-muted">{u.email}</p>
                        </TableCell>
                        <TableCell>
                          <Badge variant={u.role === 'admin' ? 'accent' : 'secondary'}>
                            <Show when={u.role === 'admin'}>
                              <Shield class="h-3 w-3" aria-hidden="true" />
                            </Show>
                            {t(`common.roles.${u.role ?? 'user'}`)}
                          </Badge>
                        </TableCell>
                        <TableCell class="tabular-nums text-xs">
                          {usage()?.numBookmarks ?? 0} /{' '}
                          {u.bookmarkQuota !== null ? u.bookmarkQuota : t('admin.users_list.unlimited')}
                        </TableCell>
                        <TableCell class="tabular-nums text-xs">
                          {formatBytes(usage()?.assetSizes ?? 0)} /{' '}
                          {u.storageQuota !== null ? formatBytes(u.storageQuota) : t('admin.users_list.unlimited')}
                        </TableCell>
                        <TableCell class="text-end">
                          <div class="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={`${t('admin.users_list.edit_user')} ${u.email}`}
                              onClick={() => openEditDialog(u)}
                            >
                              <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <Button variant="ghost" size="xs" onClick={() => setResetTarget(u)}>
                              {t('admin.users_list.reset_password')}
                            </Button>
                            <Button variant="ghost" size="xs" onClick={() => setPurgeTarget(u)}>
                              Purge quota
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={isSelf()}
                              aria-label={`${t('admin.users_list.delete_user')} ${u.email}`}
                              onClick={() => setDeleteTarget(u)}
                              class="text-danger hover:text-danger"
                            >
                              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  }}
                </For>
              </TableBody>
            </Table>
          </Show>
        </Show>
      </SettingsSection>

      <SettingsSection
        title={t('admin.invites.title', { count: invitesQuery.data()?.invites.length ?? 0 })}
        actions={
          <Button size="sm" variant="outline" onClick={() => setInviteOpen(true)}>
            <Send class="h-4 w-4" aria-hidden="true" />
            {t('admin.invites.send_invite')}
          </Button>
        }
      >
        <Show when={!invitesQuery.isLoading()} fallback={<Skeleton class="h-28 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(invitesQuery.data()?.invites.length ?? 0) > 0}
            fallback={
              <EmptyState icon={<Mail class="h-5 w-5" aria-hidden="true" />} title={t('admin.invites.no_invites')} />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.email')}</TableHead>
                  <TableHead>{t('admin.invites.invited_by')}</TableHead>
                  <TableHead>{t('common.created_at')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={invitesQuery.data()?.invites ?? []}>
                  {invite => {
                    const inviter = () => (invite as { invitedBy?: { name?: string; email?: string } }).invitedBy
                    return (
                      <TableRow>
                        <TableCell class="font-medium">{invite.email}</TableCell>
                        <TableCell class="text-xs text-text-muted">
                          {inviter()?.name ?? inviter()?.email ?? '-'}
                        </TableCell>
                        <TableCell class="text-xs text-text-muted">{formatShortDate(invite.createdAt)}</TableCell>
                        <TableCell class="text-end">
                          <div class="inline-flex items-center gap-1">
                            <ActionButton variant="ghost" size="xs" onClick={makeResendInviteHandler(invite.id)}>
                              <RotateCw class="h-3.5 w-3.5" aria-hidden="true" />
                              {t('admin.invites.resend_invite')}
                            </ActionButton>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setRevokeInviteId(invite.id)}
                              class="text-danger hover:text-danger"
                            >
                              {t('admin.invites.revoke_invite')}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  }}
                </For>
              </TableBody>
            </Table>
          </Show>
        </Show>
      </SettingsSection>

      <Dialog open={createUserOpen()} onOpenChange={setCreateUserOpen}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.users_list.create_user')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateUser} class="mt-4 space-y-3">
            <Input
              label={t('common.name')}
              value={newName()}
              onInput={event => setNewName(event.currentTarget.value)}
              required
            />
            <Input
              label={t('common.email')}
              type="email"
              value={newEmail()}
              onInput={event => setNewEmail(event.currentTarget.value)}
              required
            />
            <Select
              label={t('common.role')}
              value={newRole()}
              options={[
                { value: 'user', label: t('common.roles.user') },
                { value: 'admin', label: t('common.roles.admin') },
              ]}
              onChange={event => setNewRole(event.currentTarget.value as 'user' | 'admin')}
            />
            <PasswordInput
              label={t('common.password')}
              value={newPassword()}
              onInput={event => setNewPassword(event.currentTarget.value)}
              required
            />
            <PasswordInput
              label={t('admin.users_list.confirm_password')}
              value={newPasswordConfirm()}
              onInput={event => setNewPasswordConfirm(event.currentTarget.value)}
              required
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateUserOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createUserMutation.isPending()}>
                {t('actions.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editTarget() !== null} onOpenChange={open => !open && setEditTarget(null)}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.users_list.edit_user')}</DialogTitle>
            <DialogDescription>{editTarget()?.email}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSubmit} class="mt-4 space-y-3">
            <Select
              label={t('common.role')}
              value={editRole()}
              options={[
                { value: 'user', label: t('common.roles.user') },
                { value: 'admin', label: t('common.roles.admin') },
              ]}
              onChange={event => setEditRole(event.currentTarget.value as 'user' | 'admin')}
            />
            <Input
              label={t('admin.users_list.bookmark_quota')}
              type="number"
              min={0}
              placeholder={t('admin.users_list.unlimited')}
              value={editBookmarkQuota()}
              onInput={event => setEditBookmarkQuota(event.currentTarget.value)}
            />
            <Input
              label={t('admin.users_list.storage_quota_bytes')}
              type="number"
              min={0}
              placeholder={t('admin.users_list.unlimited')}
              value={editStorageQuota()}
              onInput={event => setEditStorageQuota(event.currentTarget.value)}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditTarget(null)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={updateUserMutation.isPending()}>
                {t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={resetTarget() !== null} onOpenChange={open => !open && setResetTarget(null)}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.users_list.reset_password')}</DialogTitle>
            <DialogDescription>{resetTarget()?.email}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} class="mt-4 space-y-3">
            <PasswordInput
              label={t('settings.info.new_password')}
              value={resetPassword()}
              onInput={event => setResetPassword(event.currentTarget.value)}
              required
            />
            <PasswordInput
              label={t('admin.users_list.confirm_password')}
              value={resetPasswordConfirm()}
              onInput={event => setResetPasswordConfirm(event.currentTarget.value)}
              required
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setResetTarget(null)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={resetPasswordMutation.isPending()}>
                {t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={inviteOpen()} onOpenChange={setInviteOpen}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('admin.invites.send_user_invitation')}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={event => {
              event.preventDefault()
              createInviteMutation.mutate(inviteEmail().trim())
            }}
            class="mt-4 space-y-3"
          >
            <Input
              label={t('admin.invites.email_address')}
              type="email"
              value={inviteEmail()}
              onInput={event => setInviteEmail(event.currentTarget.value)}
              required
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setInviteOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createInviteMutation.isPending()}>
                {t('admin.invites.send_invitation')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={purgeTarget() !== null}
        onOpenChange={open => !open && setPurgeTarget(null)}
        title={`Purge over-quota bookmarks for ${purgeTarget()?.email ?? ''}?`}
        description="Removes excess bookmarks beyond the configured user quota."
        confirmLabel="Purge"
        destructive
        onConfirm={handleConfirmPurge}
      />

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('admin.users_list.delete_user')}
        description={t('admin.users_list.delete_user_confirm_description', {
          name: deleteTarget()?.name ?? '',
        })}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteUser}
      />

      <ConfirmDialog
        open={revokeInviteId() !== null}
        onOpenChange={open => !open && setRevokeInviteId(null)}
        title={t('admin.invites.revoke_invite')}
        description={t('admin.invites.revoke_confirmation', { email: revokeInviteEmail() })}
        confirmLabel={t('admin.invites.revoke_invite')}
        destructive
        onConfirm={handleConfirmRevokeInvite}
      />
    </div>
  )
}
