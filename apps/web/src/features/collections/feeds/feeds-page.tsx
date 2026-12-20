import type { ZFeed } from '@liteuni/litekeep-shared/schemas/feeds'
import type { JSX } from '@solidjs/web'
import { ExternalLink, Pencil, Plus, RefreshCw, Rss, Trash2 } from '@lucide/solid'
import { createSignal, For, Match, Show, Switch as SolidSwitch } from 'solid-js'
import { createMutation, createQuery, feedsApi, invalidateQueries } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  IconButton,
  PageHeader,
  Skeleton,
  Switch,
  toast,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { A } from '@/router'

export function FeedFormDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  feed: ZFeed | null
  onSaved?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = createSignal('')
  const [url, setUrl] = createSignal('')
  const [importTags, setImportTags] = createSignal(false)
  const [errorText, setErrorText] = createSignal<string | null>(null)
  const [saving, setSaving] = createSignal(false)

  function syncFromProps(): void {
    const f = props.feed
    setErrorText(null)
    if (f) {
      setName(f.name)
      setUrl(f.url)
      setImportTags(f.importTags)
    } else {
      setName('')
      setUrl('')
      setImportTags(false)
    }
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const cleanName = name().trim()
    const cleanUrl = url().trim()
    if (cleanName.length === 0) {
      setErrorText(t('settings.feeds.name_error'))
      return
    }
    if (!/^https?:\/\//i.test(cleanUrl) || !URL.canParse(cleanUrl)) {
      setErrorText(t('settings.feeds.url_error'))
      return
    }
    setErrorText(null)
    setSaving(true)
    try {
      if (props.feed) {
        await feedsApi.update(props.feed.id, {
          name: cleanName,
          url: cleanUrl,
          enabled: props.feed.enabled,
          importTags: importTags(),
        })
        toast.success(t('settings.feeds.feed_updated'))
      } else {
        await feedsApi.create({
          name: cleanName,
          url: cleanUrl,
          enabled: true,
          importTags: importTags(),
        })
        toast.success(t('settings.feeds.feed_created'))
      }
      invalidateQueries(['feeds'])
      props.onOpenChange(false)
      props.onSaved?.()
    } catch (err) {
      showApiErrorToast(err, t('settings.save_failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={open => {
        if (open) {
          syncFromProps()
        }
        props.onOpenChange(open)
      }}
    >
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {props.feed ? t('settings.feeds.edit_feed') : t('settings.feeds.add_a_subscription')}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={event => void handleSubmit(event)} class="mt-4 space-y-4">
          <div class="space-y-1">
            <label for="feed-name-input" class="block text-sm font-medium text-text">
              {t('common.name')}
            </label>
            <input
              id="feed-name-input"
              type="text"
              value={name()}
              placeholder={t('settings.feeds.name_placeholder')}
              onInput={event => setName(event.currentTarget.value)}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>

          <div class="space-y-1">
            <label for="feed-url-input" class="block text-sm font-medium text-text">
              {t('common.url')}
            </label>
            <input
              id="feed-url-input"
              type="url"
              value={url()}
              placeholder="https://example.com/feed.xml"
              onInput={event => setUrl(event.currentTarget.value)}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>

          <Switch
            label={t('settings.feeds.import_tags')}
            description={t('settings.feeds.import_tags_description')}
            checked={importTags()}
            onChange={setImportTags}
          />

          <Show when={errorText()}>
            {err => (
              <p role="alert" class="text-xs font-medium text-danger">
                {err()}
              </p>
            )}
          </Show>

          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={saving()}>
              {props.feed ? t('actions.save') : t('settings.feeds.create_subscription')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function FeedStatusBadge(props: { status: ZFeed['lastFetchedStatus'] }): JSX.Element {
  const { t } = useTranslation()
  return (
    <SolidSwitch fallback={<Badge variant="secondary">{t('settings.feeds.status_pending')}</Badge>}>
      <Match when={props.status === 'success'}>
        <Badge variant="success">{t('settings.feeds.status_success')}</Badge>
      </Match>
      <Match when={props.status === 'failure'}>
        <Badge variant="danger">{t('settings.feeds.status_failed')}</Badge>
      </Match>
    </SolidSwitch>
  )
}

export function FeedsPage(): JSX.Element {
  const { t } = useTranslation()
  const [dialogOpen, setDialogOpen] = createSignal(false)
  const [editing, setEditing] = createSignal<ZFeed | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<ZFeed | null>(null)

  const feedsQuery = createQuery({
    key: ['feeds'] as const,
    fetcher: async () => feedsApi.list(),
  })

  const deleteMutation = createMutation({
    mutationFn: async (feedId: string) => feedsApi.remove(feedId),
    invalidateKeys: [['feeds']],
    onSuccess: () => {
      toast.success(t('settings.feeds.feed_deleted'))
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  async function toggleEnabled(feed: ZFeed, enabled: boolean): Promise<void> {
    try {
      await feedsApi.update(feed.id, { enabled })
      toast.success(enabled ? t('settings.feeds.feed_enabled') : t('settings.feeds.feed_disabled'))
      invalidateQueries(['feeds'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  function makeFetchNowHandler(feedId: string): () => Promise<void> {
    return async () => {
      try {
        await feedsApi.fetchNow(feedId)
        toast.success(t('settings.feeds.fetch_enqueued'))
        invalidateQueries(['feeds'])
      } catch (err) {
        showApiErrorToast(err, t('common.something_went_wrong'))
      }
    }
  }

  async function deleteSelectedFeed(): Promise<void> {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  const feeds = () => feedsQuery.data()?.feeds ?? []

  return (
    <div class="space-y-5">
      <PageHeader
        title={t('settings.feeds.rss_subscriptions')}
        description={t('settings.feeds.page_description')}
        icon={<Rss class="h-4 w-4" aria-hidden="true" />}
        actions={
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setEditing(null)
              setDialogOpen(true)
            }}
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('settings.feeds.add_a_subscription')}</span>
          </Button>
        }
      />

      <Show
        when={!feedsQuery.isLoading()}
        fallback={
          <div class="space-y-3">
            <Skeleton class="h-20 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-20 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={feeds().length > 0}
          fallback={
            <EmptyState
              icon={<Rss class="h-5 w-5" aria-hidden="true" />}
              title={t('settings.feeds.no_feeds')}
              description={t('settings.feeds.no_feeds_description')}
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setEditing(null)
                    setDialogOpen(true)
                  }}
                >
                  <Plus class="h-4 w-4" aria-hidden="true" />
                  <span>{t('settings.feeds.add_a_subscription')}</span>
                </Button>
              }
            />
          }
        >
          <div class="space-y-3">
            <For each={feeds()} keyed={feed => feed.id}>
              {feed => (
                <Card class="p-4">
                  <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <A
                          href={`/dashboard/feeds/${feed().id}`}
                          class="truncate text-base font-semibold text-text hover:text-accent hover:underline"
                        >
                          {feed().name}
                        </A>
                        <FeedStatusBadge status={feed().lastFetchedStatus} />
                      </div>
                      <div class="flex flex-wrap items-center gap-3 text-xs text-text-muted">
                        <a
                          href={feed().url}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 hover:text-accent"
                        >
                          <span class="max-w-xs truncate">{feed().url}</span>
                          <ExternalLink class="h-3 w-3 shrink-0" aria-hidden="true" />
                        </a>
                        <Show when={feed().lastFetchedAt}>
                          {fetchedAt => (
                            <span>
                              {t('settings.feeds.last_fetch')}: {formatShortDate(fetchedAt())}
                            </span>
                          )}
                        </Show>
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-2">
                      <Switch
                        aria-label={t('settings.feeds.feed_enabled_toggle', { name: feed().name })}
                        checked={feed().enabled}
                        onChange={checked => void toggleEnabled(feed(), checked)}
                      />
                      <ActionButton size="xs" variant="outline" onClick={makeFetchNowHandler(feed().id)}>
                        <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.fetch_now')}</span>
                      </ActionButton>
                      <IconButton
                        size="xs"
                        variant="ghost"
                        label={t('actions.edit')}
                        onClick={() => {
                          setEditing(feed())
                          setDialogOpen(true)
                        }}
                      >
                        <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        size="xs"
                        variant="ghost"
                        label={t('actions.delete')}
                        onClick={() => setDeleteTarget(feed())}
                      >
                        <Trash2 class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>
                </Card>
              )}
            </For>
          </div>
        </Show>
      </Show>

      <FeedFormDialog open={dialogOpen()} onOpenChange={setDialogOpen} feed={editing()} />

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => {
          if (!open) {
            setDeleteTarget(null)
          }
        }}
        destructive
        title={t('actions.delete')}
        description={deleteTarget() ? t('settings.feeds.delete_description', { name: deleteTarget()!.name }) : ''}
        confirmLabel={t('actions.delete')}
        onConfirm={deleteSelectedFeed}
      />
    </div>
  )
}
