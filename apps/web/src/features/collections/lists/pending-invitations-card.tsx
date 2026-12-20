import type { JSX } from '@solidjs/web'
import { Check, Mail, X } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import { ActionButton, Badge, Card, CardContent, CardHeader, CardTitle, toast } from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'

export function PendingInvitationsCard(): JSX.Element {
  const { t } = useTranslation()

  const invitationsQuery = createQuery({
    key: ['lists', 'invitations'] as const,
    fetcher: async () => listsApi.invitations(),
  })

  async function accept(invitationId: string): Promise<void> {
    try {
      await listsApi.acceptInvitation(invitationId)
      toast.success(t('lists.invitations.accepted'))
      invalidateQueries(['lists'])
    } catch (err) {
      showApiErrorToast(err, t('lists.invitations.failed_to_accept'))
    }
  }

  async function decline(invitationId: string): Promise<void> {
    try {
      await listsApi.declineInvitation(invitationId)
      toast.success(t('lists.invitations.declined'))
      invalidateQueries(['lists'])
    } catch (err) {
      showApiErrorToast(err, t('lists.invitations.failed_to_decline'))
    }
  }

  function makeAcceptHandler(invitationId: string): () => Promise<void> {
    return async () => accept(invitationId)
  }

  function makeDeclineHandler(invitationId: string): () => Promise<void> {
    return async () => decline(invitationId)
  }

  const invitations = () => invitationsQuery.data()?.invitations ?? []

  return (
    <Show when={invitations().length > 0}>
      <Card>
        <CardHeader class="pb-3">
          <div class="flex items-center gap-2">
            <Mail class="h-4 w-4 text-accent" aria-hidden="true" />
            <CardTitle>{t('lists.invitations.pending')}</CardTitle>
            <Badge variant="accent">{invitations().length}</Badge>
          </div>
        </CardHeader>
        <CardContent class="space-y-2">
          <For each={invitations()}>
            {inv => (
              <div class="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-surface-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0 space-y-0.5">
                  <div class="flex items-center gap-2">
                    <span class="text-base">{inv.list.icon}</span>
                    <span class="truncate font-semibold text-text">{inv.list.name}</span>
                    <Badge variant="secondary">{t(`lists.collaborators.${inv.role}`)}</Badge>
                  </div>
                  <Show when={inv.list.owner}>
                    {owner => (
                      <p class="text-xs text-text-muted">
                        {t('lists.invitations.invited_by')}: {owner().name ?? owner().email}
                      </p>
                    )}
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <ActionButton size="xs" variant="primary" onClick={makeAcceptHandler(inv.id)}>
                    <Check class="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('lists.invitations.accept')}</span>
                  </ActionButton>
                  <ActionButton size="xs" variant="outline" onClick={makeDeclineHandler(inv.id)}>
                    <X class="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('lists.invitations.decline')}</span>
                  </ActionButton>
                </div>
              </div>
            )}
          </For>
        </CardContent>
      </Card>
    </Show>
  )
}
