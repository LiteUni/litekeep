import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { JSX } from '@solidjs/web'
import { Globe, RefreshCw, Rss } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import {
  ActionButton,
  Button,
  CopyButton,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Separator,
  Switch,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'

export function ShareListModal(props: {
  list: ZBookmarkList
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpdated?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [updatingPublic, setUpdatingPublic] = createSignal(false)
  const [updatingRss, setUpdatingRss] = createSignal(false)

  const rssQuery = createQuery({
    key: () => ['lists', props.list.id, 'rss-token'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.getRssToken(props.list.id),
  })

  const origin = () => (typeof window !== 'undefined' ? window.location.origin : '')
  const publicUrl = () => `${origin()}/public/lists/${props.list.id}`
  const rssToken = () => rssQuery.data()?.token ?? null
  const rssUrl = () =>
    rssToken() !== null ? `${origin()}/api/v1/rss/lists/${props.list.id}?token=${encodeURIComponent(rssToken()!)}` : ''

  async function togglePublic(next: boolean): Promise<void> {
    if (updatingPublic()) {
      return
    }
    setUpdatingPublic(true)
    try {
      await listsApi.update(props.list.id, { public: next })
      invalidateQueries(['lists'])
      props.onUpdated?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setUpdatingPublic(false)
    }
  }

  async function toggleRss(enabled: boolean): Promise<void> {
    if (updatingRss()) {
      return
    }
    setUpdatingRss(true)
    try {
      if (enabled) {
        await listsApi.createRssToken(props.list.id)
      } else {
        await listsApi.deleteRssToken(props.list.id)
      }
      void rssQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setUpdatingRss(false)
    }
  }

  const handleRegenRss = async (): Promise<void> => toggleRss(true)

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('lists.share_list')}</DialogTitle>
        </DialogHeader>

        <div class="mt-4 space-y-5">
          <div class="space-y-3">
            <Switch
              label={t('lists.public_list.title')}
              description={t('lists.public_list.description')}
              checked={props.list.public}
              disabled={updatingPublic()}
              onChange={checked => void togglePublic(checked)}
            />
            <Show when={props.list.public}>
              <div class="flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface-muted/50 p-2">
                <Globe class="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                <input
                  type="text"
                  readonly
                  value={publicUrl()}
                  aria-label={t('lists.public_list.share_link')}
                  class="min-w-0 flex-1 bg-transparent font-mono text-xs text-text focus:outline-none"
                />
                <CopyButton value={publicUrl()} size="xs" />
              </div>
            </Show>
          </div>

          <Separator />

          <div class="space-y-3">
            <Switch
              label={t('lists.rss.title')}
              description={t('lists.rss.description')}
              checked={rssToken() !== null}
              disabled={updatingRss() || rssQuery.isLoading()}
              onChange={checked => void toggleRss(checked)}
            />
            <Show when={rssToken() !== null}>
              <div class="flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface-muted/50 p-2">
                <Rss class="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                <input
                  type="text"
                  readonly
                  value={rssUrl()}
                  aria-label={t('lists.rss.feed_url')}
                  class="min-w-0 flex-1 bg-transparent font-mono text-xs text-text focus:outline-none"
                />
                <CopyButton value={rssUrl()} size="xs" />
                <ActionButton size="xs" variant="ghost" onClick={handleRegenRss}>
                  <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                  <span class="sr-only">{t('actions.regenerate')}</span>
                </ActionButton>
              </div>
            </Show>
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
