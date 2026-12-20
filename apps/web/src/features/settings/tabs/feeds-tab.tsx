import type { ZFeed } from '@liteuni/litekeep-shared/schemas/feeds'
import type { JSX } from '@solidjs/web'
import { Pencil, Plus, RefreshCw, Rss, Trash2 } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { createMutation, createQuery, feedsApi } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

/**
 * RSS feed subscriptions list with create, edit, manual fetch, and deletion
 */
export function FeedsTab(): JSX.Element {
  const { t } = useTranslation()

  const feedsQuery = createQuery({
    key: ['feeds'] as const,
    fetcher: async () => feedsApi.list(),
  })

  const [dialogOpen, setDialogOpen] = createSignal(false)
  const [editingFeed, setEditingFeed] = createSignal<ZFeed | null>(null)
  const [name, setName] = createSignal('')
  const [url, setUrl] = createSignal('')
  const [enabled, setEnabled] = createSignal(true)
  const [importTags, setImportTags] = createSignal(false)
  const [deleteTarget, setDeleteTarget] = createSignal<ZFeed | null>(null)

  const createMutationState = createMutation({
    mutationFn: async (body: { name: string; url: string; enabled: boolean; importTags: boolean }) =>
      feedsApi.create(body),
    invalidateKeys: [['feeds']],
    onSuccess: () => {
      setDialogOpen(false)
      pushToast({ title: t('settings.feeds.feed_created'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const updateMutation = createMutation({
    mutationFn: async (input: {
      feedId: string
      body: { name?: string; url?: string; enabled?: boolean; importTags?: boolean }
    }) => feedsApi.update(input.feedId, input.body),
    invalidateKeys: [['feeds']],
    onSuccess: () => {
      setDialogOpen(false)
      pushToast({ title: t('settings.feeds.feed_updated'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteMutation = createMutation({
    mutationFn: async (feedId: string) => feedsApi.remove(feedId),
    invalidateKeys: [['feeds']],
    onSuccess: () => showSuccessToast(t('settings.feeds.feed_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleFetchFeedNow = async (feedId: string): Promise<void> => {
    try {
      await feedsApi.fetchNow(feedId)
      showSuccessToast(t('settings.feeds.fetch_enqueued'))
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    }
  }

  const makeFetchNowHandler =
    (feedId: string): (() => Promise<void>) =>
    async () =>
      handleFetchFeedNow(feedId)

  const handleConfirmDeleteFeed = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  function openCreate(): void {
    setEditingFeed(null)
    setName('')
    setUrl('')
    setEnabled(true)
    setImportTags(false)
    setDialogOpen(true)
  }

  function openEdit(feed: ZFeed): void {
    setEditingFeed(feed)
    setName(feed.name)
    setUrl(feed.url)
    setEnabled(feed.enabled)
    setImportTags(feed.importTags)
    setDialogOpen(true)
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault()
    const payload = {
      name: name().trim(),
      url: url().trim(),
      enabled: enabled(),
      importTags: importTags(),
    }
    if (payload.name.length === 0) {
      pushToast({ title: t('settings.feeds.name_error'), variant: 'error' })
      return
    }
    const existing = editingFeed()
    if (existing === null) {
      createMutationState.mutate(payload)
    } else {
      updateMutation.mutate({ feedId: existing.id, body: payload })
    }
  }

  const statusVariant = (status: ZFeed['lastFetchedStatus']): 'success' | 'danger' | 'secondary' => {
    if (status === 'success') return 'success'
    if (status === 'failure') return 'danger'
    return 'secondary'
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.feeds.rss_subscriptions')}
        description={t('settings.feeds.page_description')}
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('settings.feeds.add_a_subscription')}
          </Button>
        }
      >
        <Show when={!feedsQuery.isLoading()} fallback={<Skeleton class="h-36 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(feedsQuery.data()?.feeds.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Rss class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.feeds.no_feeds')}
                description={t('settings.feeds.no_feeds_description')}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.name')}</TableHead>
                  <TableHead>{t('common.url')}</TableHead>
                  <TableHead>{t('settings.feeds.last_status')}</TableHead>
                  <TableHead>{t('settings.feeds.last_fetch')}</TableHead>
                  <TableHead>{t('settings.feeds.feed_enabled')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={feedsQuery.data()?.feeds ?? []}>
                  {feed => (
                    <TableRow>
                      <TableCell class="font-medium">{feed.name}</TableCell>
                      <TableCell class="max-w-64 truncate text-xs text-text-muted">{feed.url}</TableCell>
                      <TableCell>
                        <Badge variant={statusVariant(feed.lastFetchedStatus)}>
                          {feed.lastFetchedStatus === 'success'
                            ? t('settings.feeds.status_success')
                            : feed.lastFetchedStatus === 'failure'
                              ? t('settings.feeds.status_failed')
                              : t('settings.feeds.status_pending')}
                        </Badge>
                      </TableCell>
                      <TableCell class="text-xs text-text-muted">
                        {feed.lastFetchedAt !== null ? formatShortDate(feed.lastFetchedAt) : '-'}
                      </TableCell>
                      <TableCell>
                        <Switch
                          aria-label={t('settings.feeds.feed_enabled_toggle', { name: feed.name })}
                          checked={feed.enabled}
                          onChange={next => updateMutation.mutate({ feedId: feed.id, body: { enabled: next } })}
                        />
                      </TableCell>
                      <TableCell class="text-end">
                        <div class="inline-flex items-center gap-1">
                          <ActionButton
                            variant="ghost"
                            size="xs"
                            aria-label={`${t('actions.fetch_now')} ${feed.name}`}
                            onClick={makeFetchNowHandler(feed.id)}
                          >
                            <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                          </ActionButton>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={t('actions.edit')}
                            onClick={() => openEdit(feed)}
                          >
                            <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={t('actions.delete')}
                            onClick={() => setDeleteTarget(feed)}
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
              {editingFeed() === null ? t('settings.feeds.create_subscription') : t('settings.feeds.edit_feed')}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} class="mt-4 space-y-4">
            <Input
              label={t('common.name')}
              placeholder={t('settings.feeds.name_placeholder')}
              value={name()}
              onInput={event => setName(event.currentTarget.value)}
              required
            />
            <Input
              label={t('common.url')}
              type="url"
              placeholder="https://example.com/feed.xml"
              value={url()}
              onInput={event => setUrl(event.currentTarget.value)}
              required
            />
            <Switch label={t('settings.feeds.feed_enabled')} checked={enabled()} onChange={setEnabled} />
            <Switch
              label={t('settings.feeds.import_tags')}
              description={t('settings.feeds.import_tags_description')}
              checked={importTags()}
              onChange={setImportTags}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createMutationState.isPending() || updateMutation.isPending()}>
                {t('actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('actions.delete')}
        description={t('settings.feeds.delete_description', { name: deleteTarget()?.name ?? '' })}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteFeed}
      />
    </div>
  )
}
