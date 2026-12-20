import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { ArrowLeft, Pencil, RefreshCw, Rss, Trash2 } from '@lucide/solid'
import { createMemo, createSignal, Show } from 'solid-js'
import { bookmarksApi, createInfiniteQuery, createQuery, feedsApi, invalidateQueries } from '@/api'
import { ActionButton, Alert, Button, ConfirmDialog, PageHeader, Skeleton, toast } from '@/components/ui'
import { BookmarksWorkspace, getErrorMessage, showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { A, useNavigate, useParams } from '@/router'
import { FeedFormDialog, FeedStatusBadge } from './feeds-page'

export function FeedDetailPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = useParams<{ feedId: string }>()
  const feedId = () => params.feedId ?? ''

  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')
  const [editOpen, setEditOpen] = createSignal(false)
  const [deleteOpen, setDeleteOpen] = createSignal(false)

  const feedQuery = createQuery({
    key: () => ['feeds', 'detail', feedId()] as const,
    enabled: () => feedId().length > 0,
    fetcher: async () => feedsApi.get(feedId()),
  })

  const bookmarksQuery = createInfiniteQuery({
    key: () => ['bookmarks', 'feed', feedId(), sortOrder()] as const,
    enabled: () => feedId().length > 0,
    fetcher: async cursor =>
      bookmarksApi.list({
        rssFeedId: feedId(),
        sortOrder: sortOrder(),
        cursor: cursor ?? undefined,
        limit: 30,
        includeContent: true,
      }),
    getNextCursor: last => last.nextCursor,
  })

  const bookmarks = createMemo(() => bookmarksQuery.pages().flatMap(page => page.bookmarks))

  async function handleFetchNow(): Promise<void> {
    try {
      await feedsApi.fetchNow(feedId())
      toast.success(t('settings.feeds.fetch_enqueued'))
      void feedQuery.refetch()
      void bookmarksQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function handleDelete(): Promise<void> {
    try {
      await feedsApi.remove(feedId())
      toast.success(t('settings.feeds.feed_deleted'))
      invalidateQueries(['feeds'])
      navigate('/dashboard/feeds', { replace: true })
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  return (
    <Show
      when={!feedQuery.isLoading()}
      fallback={
        <div class="space-y-4">
          <Skeleton class="h-16 w-full rounded-[var(--radius-lg)]" />
          <Skeleton class="h-64 w-full rounded-[var(--radius-xl)]" />
        </div>
      }
    >
      <Show when={feedQuery.data()} fallback={<Alert variant="danger">{t('settings.feeds.no_feeds')}</Alert>}>
        {feed => (
          <>
            <BookmarksWorkspace
              headerSlot={
                <PageHeader
                  leading={
                    <A
                      href="/dashboard/feeds"
                      class="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-text-muted hover:bg-surface-hover hover:text-text"
                      aria-label={t('shell.feeds')}
                    >
                      <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                    </A>
                  }
                  title={feed().name}
                  description={feed().url}
                  icon={<Rss class="h-4 w-4" aria-hidden="true" />}
                  actions={
                    <div class="flex flex-wrap items-center gap-2">
                      <FeedStatusBadge status={feed().lastFetchedStatus} />
                      <ActionButton size="sm" variant="outline" onClick={handleFetchNow}>
                        <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.fetch_now')}</span>
                      </ActionButton>
                      <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                        <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.edit')}</span>
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setDeleteOpen(true)}>
                        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.delete')}</span>
                      </Button>
                    </div>
                  }
                />
              }
              bookmarks={bookmarks()}
              isLoading={bookmarksQuery.isLoading()}
              error={getErrorMessage(bookmarksQuery.error())}
              hasNextPage={bookmarksQuery.hasNextPage()}
              isFetchingNextPage={bookmarksQuery.isFetchingNextPage()}
              onLoadMore={() => void bookmarksQuery.fetchNextPage()}
              onRetry={() => void bookmarksQuery.refetch()}
              onChanged={() => void bookmarksQuery.refetch()}
              sortOrder={sortOrder()}
              onSortOrderChange={setSortOrder}
              emptyIcon={<Rss class="h-5 w-5" aria-hidden="true" />}
              emptyTitle={t('banners.no_bookmarks.title')}
            />

            <FeedFormDialog
              open={editOpen()}
              onOpenChange={setEditOpen}
              feed={feed()}
              onSaved={() => void feedQuery.refetch()}
            />

            <ConfirmDialog
              open={deleteOpen()}
              onOpenChange={setDeleteOpen}
              destructive
              title={t('actions.delete')}
              description={t('settings.feeds.delete_description', { name: feed().name })}
              confirmLabel={t('actions.delete')}
              onConfirm={handleDelete}
            />
          </>
        )}
      </Show>
    </Show>
  )
}
