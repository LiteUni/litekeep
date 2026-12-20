import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { ArrowLeft, GitMerge, Pencil, Tag, Trash2 } from '@lucide/solid'
import { createMemo, createSignal, Show } from 'solid-js'
import { createInfiniteQuery, createQuery, invalidateQueries, tagsApi } from '@/api'
import { Alert, Badge, Button, ConfirmDialog, PageHeader, Skeleton } from '@/components/ui'
import { BookmarksWorkspace, getErrorMessage, showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { A, useNavigate, useParams } from '@/router'
import { MergeTagModal, RenameTagModal } from './tag-modals'

export function TagDetailPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = useParams<{ tagId: string }>()
  const tagId = () => params.tagId ?? ''

  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')
  const [renameOpen, setRenameOpen] = createSignal(false)
  const [mergeOpen, setMergeOpen] = createSignal(false)
  const [deleteOpen, setDeleteOpen] = createSignal(false)

  const tagQuery = createQuery({
    key: () => ['tags', 'detail', tagId()] as const,
    enabled: () => tagId().length > 0,
    fetcher: async () => tagsApi.get(tagId()),
  })

  const bookmarksQuery = createInfiniteQuery({
    key: () => ['bookmarks', 'tag', tagId(), sortOrder()] as const,
    enabled: () => tagId().length > 0,
    fetcher: async cursor =>
      tagsApi.bookmarks(tagId(), {
        cursor: cursor ?? undefined,
        limit: 30,
        sortOrder: sortOrder(),
      }),
    getNextCursor: last => last.nextCursor,
  })

  const bookmarks = createMemo(() => bookmarksQuery.pages().flatMap(page => page.bookmarks))

  async function handleDelete(): Promise<void> {
    try {
      await tagsApi.remove(tagId())
      invalidateQueries(['tags'])
      navigate('/dashboard/tags', { replace: true })
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  return (
    <Show
      when={!tagQuery.isLoading()}
      fallback={
        <div class="space-y-4">
          <Skeleton class="h-16 w-full rounded-[var(--radius-lg)]" />
          <Skeleton class="h-64 w-full rounded-[var(--radius-xl)]" />
        </div>
      }
    >
      <Show when={tagQuery.data()} fallback={<Alert variant="danger">{t('tags.none_found')}</Alert>}>
        {tag => (
          <>
            <BookmarksWorkspace
              headerSlot={
                <PageHeader
                  leading={
                    <A
                      href="/dashboard/tags"
                      class="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-text-muted hover:bg-surface-hover hover:text-text"
                      aria-label={t('tags.all_tags')}
                    >
                      <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                    </A>
                  }
                  title={`#${tag().name}`}
                  icon={<Tag class="h-4 w-4" aria-hidden="true" />}
                  description={`${t('tags.attached_by_you', {
                    count: tag().numBookmarksByAttachedType?.human ?? 0,
                  })} · ${t('tags.attached_by_ai', {
                    count: tag().numBookmarksByAttachedType?.ai ?? 0,
                  })}`}
                  actions={
                    <div class="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">
                        {t('tags.items_count', { count: tag().numBookmarks ?? bookmarks().length })}
                      </Badge>
                      <Button size="sm" variant="outline" onClick={() => setRenameOpen(true)}>
                        <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.rename')}</span>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setMergeOpen(true)}>
                        <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.merge')}</span>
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
              onChanged={() => {
                void tagQuery.refetch()
                void bookmarksQuery.refetch()
              }}
              sortOrder={sortOrder()}
              onSortOrderChange={setSortOrder}
              emptyIcon={<Tag class="h-5 w-5" aria-hidden="true" />}
              emptyTitle={t('banners.no_bookmarks.title')}
            />

            <RenameTagModal
              tag={tag()}
              open={renameOpen()}
              onOpenChange={setRenameOpen}
              onRenamed={() => void tagQuery.refetch()}
            />

            <MergeTagModal
              sourceTags={[tag()]}
              open={mergeOpen()}
              onOpenChange={setMergeOpen}
              onMerged={targetId => navigate(`/dashboard/tags/${targetId}`, { replace: true })}
            />

            <ConfirmDialog
              open={deleteOpen()}
              onOpenChange={setDeleteOpen}
              destructive
              title={t('actions.delete')}
              description={t('common.delete_named', { name: `#${tag().name}` })}
              confirmLabel={t('actions.delete')}
              onConfirm={handleDelete}
            />
          </>
        )}
      </Show>
    </Show>
  )
}
