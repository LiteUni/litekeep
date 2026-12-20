import type { ZWebhook, ZWebhookEvent } from '@liteuni/litekeep-shared/schemas/webhooks'
import type { JSX } from '@solidjs/web'
import { Pencil, Plus, Trash2, Webhook } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { createMutation, createQuery, webhooksApi } from '@/api'
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  PasswordInput,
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
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

const webhookEvents: ZWebhookEvent[] = ['created', 'edited', 'crawled']

/**
 * Outbound webhook subscriptions for bookmark lifecycle events
 */
export function WebhooksTab(): JSX.Element {
  const { t } = useTranslation()

  const webhooksQuery = createQuery({
    key: ['webhooks'] as const,
    fetcher: async () => webhooksApi.list(),
  })

  const [dialogOpen, setDialogOpen] = createSignal(false)
  const [editing, setEditing] = createSignal<ZWebhook | null>(null)
  const [url, setUrl] = createSignal('')
  const [events, setEvents] = createSignal<ZWebhookEvent[]>(['created'])
  const [token, setToken] = createSignal('')
  const [deleteTarget, setDeleteTarget] = createSignal<ZWebhook | null>(null)

  const createMutationState = createMutation({
    mutationFn: async (body: { url: string; events: ZWebhookEvent[]; token?: string }) => webhooksApi.create(body),
    invalidateKeys: [['webhooks']],
    onSuccess: () => {
      setDialogOpen(false)
      pushToast({ title: t('settings.webhooks.webhook_created'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const updateMutation = createMutation({
    mutationFn: async (input: {
      webhookId: string
      body: { url?: string; events?: ZWebhookEvent[]; token?: string }
    }) => webhooksApi.update(input.webhookId, input.body),
    invalidateKeys: [['webhooks']],
    onSuccess: () => {
      setDialogOpen(false)
      pushToast({ title: t('settings.webhooks.webhook_updated'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteMutation = createMutation({
    mutationFn: async (webhookId: string) => webhooksApi.remove(webhookId),
    invalidateKeys: [['webhooks']],
    onSuccess: () => showSuccessToast(t('settings.webhooks.webhook_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleConfirmDeleteWebhook = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  function openCreate(): void {
    setEditing(null)
    setUrl('')
    setEvents(['created'])
    setToken('')
    setDialogOpen(true)
  }

  function openEdit(webhook: ZWebhook): void {
    setEditing(webhook)
    setUrl(webhook.url)
    setEvents([...webhook.events])
    setToken('')
    setDialogOpen(true)
  }

  function toggleEvent(ev: ZWebhookEvent, checked: boolean): void {
    setEvents(prev => (checked ? [...new Set([...prev, ev])] : prev.filter(item => item !== ev)))
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault()
    if (events().length === 0) {
      pushToast({ title: t('settings.webhooks.events.select_at_least_one'), variant: 'error' })
      return
    }
    const trimmedToken = token().trim()
    const existing = editing()
    if (existing === null) {
      createMutationState.mutate({
        url: url().trim(),
        events: events(),
        token: trimmedToken.length > 0 ? trimmedToken : undefined,
      })
    } else {
      updateMutation.mutate({
        webhookId: existing.id,
        body: {
          url: url().trim(),
          events: events(),
          ...(trimmedToken.length > 0 ? { token: trimmedToken } : {}),
        },
      })
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.webhooks.webhooks')}
        description={t('settings.webhooks.description')}
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('settings.webhooks.create_webhook')}
          </Button>
        }
      >
        <Show when={!webhooksQuery.isLoading()} fallback={<Skeleton class="h-32 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(webhooksQuery.data()?.webhooks.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Webhook class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.webhooks.no_webhooks')}
                description={t('settings.webhooks.no_webhooks_description')}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('settings.webhooks.webhook_url')}</TableHead>
                  <TableHead>{t('settings.webhooks.events.title')}</TableHead>
                  <TableHead>{t('settings.webhooks.auth_token')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={webhooksQuery.data()?.webhooks ?? []}>
                  {webhook => (
                    <TableRow>
                      <TableCell class="max-w-72 truncate font-mono text-xs">{webhook.url}</TableCell>
                      <TableCell>
                        <div class="flex flex-wrap gap-1">
                          <For each={webhook.events}>
                            {ev => <Badge variant="outline">{t(`settings.webhooks.events.${ev}`)}</Badge>}
                          </For>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={webhook.hasToken ? 'success' : 'secondary'}>
                          {webhook.hasToken ? t('settings.webhooks.token_set') : t('settings.webhooks.token_not_set')}
                        </Badge>
                      </TableCell>
                      <TableCell class="text-end">
                        <div class="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={t('actions.edit')}
                            onClick={() => openEdit(webhook)}
                          >
                            <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={t('settings.webhooks.delete_webhook')}
                            onClick={() => setDeleteTarget(webhook)}
                            class="text-danger hover:text-danger"
                          >
                            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>
          </Show>
        </Show>
      </SettingsSection>

      <Dialog open={dialogOpen()} onOpenChange={setDialogOpen}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing() === null ? t('settings.webhooks.create_webhook') : t('settings.webhooks.edit_webhook')}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} class="mt-4 space-y-4">
            <Input
              label={t('settings.webhooks.webhook_url')}
              type="url"
              placeholder="https://hooks.example.com/litekeep"
              value={url()}
              onInput={event => setUrl(event.currentTarget.value)}
              required
            />
            <div class="space-y-2">
              <p class="text-sm font-medium text-text">{t('settings.webhooks.events.title')}</p>
              <div class="flex flex-wrap gap-4">
                <For each={webhookEvents}>
                  {ev => (
                    <Checkbox
                      label={t(`settings.webhooks.events.${ev}`)}
                      checked={events().includes(ev)}
                      onChange={checked => toggleEvent(ev, checked)}
                    />
                  )}
                </For>
              </div>
            </div>
            <PasswordInput
              label={
                editing() === null ? t('settings.webhooks.add_auth_token') : t('settings.webhooks.edit_auth_token')
              }
              hint={t('settings.webhooks.auth_token_description')}
              value={token()}
              onInput={event => setToken(event.currentTarget.value)}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createMutationState.isPending() || updateMutation.isPending()}>
                {editing() === null ? t('settings.webhooks.create_webhook_submit') : t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('settings.webhooks.delete_webhook_title')}
        description={t('settings.webhooks.delete_webhook_confirmation')}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteWebhook}
      />
    </div>
  )
}
