import type { ListCollaborator } from '@/api'
import type { JSX } from '@solidjs/web'
import { Crown, Trash2, UserPlus } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Select,
  toast,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'

export interface ManageCollaboratorsModalProps {
  listId: string
  isOwner: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function ManageCollaboratorsModal(props: ManageCollaboratorsModalProps): JSX.Element {
  const { t } = useTranslation()
  const [email, setEmail] = createSignal('')
  const [role, setRole] = createSignal<'viewer' | 'editor'>('viewer')
  const [inviting, setInviting] = createSignal(false)

  const collaboratorsQuery = createQuery({
    key: () => ['lists', props.listId, 'collaborators'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.collaborators(props.listId),
  })

  async function handleInvite(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const clean = email().trim()
    if (clean.length === 0) {
      toast.error(t('lists.collaborators.please_enter_email'))
      return
    }
    setInviting(true)
    try {
      await listsApi.inviteCollaborator(props.listId, { email: clean, role: role() })
      toast.success(t('lists.collaborators.invitation_sent'))
      setEmail('')
      invalidateQueries(['lists', props.listId, 'collaborators'])
      void collaboratorsQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('lists.collaborators.failed_to_add'))
    } finally {
      setInviting(false)
    }
  }

  async function handleRoleChange(userId: string, nextRole: 'viewer' | 'editor'): Promise<void> {
    try {
      await listsApi.updateCollaborator(props.listId, userId, nextRole)
      toast.success(t('lists.collaborators.role_updated'))
      void collaboratorsQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('lists.collaborators.failed_to_update_role'))
    }
  }

  async function handleRemoveOrRevoke(entry: ListCollaborator): Promise<void> {
    try {
      if (entry.status === 'pending' || entry.status === 'declined') {
        await listsApi.revokeInvitation(entry.id)
        toast.success(t('lists.collaborators.invitation_revoked'))
      } else {
        await listsApi.removeCollaborator(props.listId, entry.userId)
        toast.success(t('lists.collaborators.removed'))
      }
      invalidateQueries(['lists', props.listId, 'collaborators'])
      void collaboratorsQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('lists.collaborators.failed_to_remove'))
    }
  }

  const owner = () => collaboratorsQuery.data()?.owner ?? null
  const collaborators = () => collaboratorsQuery.data()?.collaborators ?? []

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.isOwner ? t('lists.collaborators.manage') : t('lists.collaborators.view')}</DialogTitle>
          <DialogDescription>
            {props.isOwner ? t('lists.collaborators.add_or_remove') : t('lists.collaborators.people_with_access')}
          </DialogDescription>
        </DialogHeader>

        <div class="mt-4 space-y-5">
          <Show when={props.isOwner}>
            <form onSubmit={event => void handleInvite(event)} class="space-y-2.5">
              <label for="collab-email-input" class="block text-xs font-medium text-text-muted">
                {t('lists.collaborators.add')}
              </label>
              <div class="flex flex-col gap-2 sm:flex-row">
                <input
                  id="collab-email-input"
                  type="email"
                  value={email()}
                  placeholder={t('lists.collaborators.enter_email')}
                  onInput={event => setEmail(event.currentTarget.value)}
                  class="lk-field-input h-9 flex-1 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
                />
                <Select
                  aria-label={t('common.role')}
                  value={role()}
                  onChange={event => setRole(event.currentTarget.value === 'editor' ? 'editor' : 'viewer')}
                  options={[
                    { value: 'viewer', label: t('lists.collaborators.viewer') },
                    { value: 'editor', label: t('lists.collaborators.editor') },
                  ]}
                  containerClass="sm:w-32"
                />
                <Button type="submit" size="sm" loading={inviting()}>
                  <UserPlus class="h-4 w-4" aria-hidden="true" />
                  <span>{t('actions.add')}</span>
                </Button>
              </div>
            </form>
          </Show>

          <div class="space-y-2">
            <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {t('lists.collaborators.current')}
            </p>
            <div class="divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-surface">
              <Show when={owner()}>
                {ownerUser => (
                  <div class="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div class="flex min-w-0 items-center gap-2.5">
                      <Avatar src={ownerUser().image} name={ownerUser().name} size="sm" />
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium text-text">{ownerUser().name ?? ownerUser().email}</p>
                        <Show when={ownerUser().email}>
                          {addr => <p class="truncate text-xs text-text-muted">{addr()}</p>}
                        </Show>
                      </div>
                    </div>
                    <Badge variant="accent" class="gap-1">
                      <Crown class="h-3 w-3" aria-hidden="true" />
                      <span>{t('lists.collaborators.owner')}</span>
                    </Badge>
                  </div>
                )}
              </Show>

              <Show
                when={collaborators().length > 0}
                fallback={
                  <p class="px-3 py-4 text-center text-xs text-text-muted">
                    {props.isOwner
                      ? t('lists.collaborators.no_collaborators')
                      : t('lists.collaborators.no_collaborators_readonly')}
                  </p>
                }
              >
                <For each={collaborators()}>
                  {entry => (
                    <div class="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div class="flex min-w-0 items-center gap-2.5">
                        <Avatar src={entry.user.image} name={entry.user.name ?? entry.user.email} size="sm" />
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <p class="truncate text-sm font-medium text-text">{entry.user.name ?? entry.user.email}</p>
                            <Show when={entry.status === 'pending'}>
                              <Badge variant="warning" class="text-[10px]">
                                {t('lists.collaborators.pending')}
                              </Badge>
                            </Show>
                            <Show when={entry.status === 'declined'}>
                              <Badge variant="danger" class="text-[10px]">
                                {t('lists.collaborators.declined')}
                              </Badge>
                            </Show>
                          </div>
                          <Show when={entry.user.email}>
                            <p class="truncate text-xs text-text-muted">{entry.user.email}</p>
                          </Show>
                        </div>
                      </div>

                      <div class="flex shrink-0 items-center gap-1.5">
                        <Show
                          when={props.isOwner && entry.status === 'accepted'}
                          fallback={<Badge variant="secondary">{t(`lists.collaborators.${entry.role}`)}</Badge>}
                        >
                          <Select
                            aria-label={t('common.role')}
                            value={entry.role}
                            onChange={event =>
                              void handleRoleChange(
                                entry.userId,
                                event.currentTarget.value === 'editor' ? 'editor' : 'viewer',
                              )
                            }
                            options={[
                              { value: 'viewer', label: t('lists.collaborators.viewer') },
                              { value: 'editor', label: t('lists.collaborators.editor') },
                            ]}
                            containerClass="w-28"
                          />
                        </Show>
                        <Show when={props.isOwner}>
                          <IconButton
                            size="xs"
                            variant="ghost"
                            label={entry.status === 'pending' ? t('lists.collaborators.revoke') : t('actions.remove')}
                            onClick={() => void handleRemoveOrRevoke(entry)}
                          >
                            <Trash2 class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                          </IconButton>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('actions.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
