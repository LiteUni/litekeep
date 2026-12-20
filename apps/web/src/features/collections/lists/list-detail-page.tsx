import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { FolderKanban } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { createInfiniteQuery, createQuery, listsApi } from '@/api'
import { Alert, Badge, Skeleton } from '@/components/ui'
import { BookmarksWorkspace, getErrorMessage } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { A, useParams } from '@/router'
import { ListHeader } from './list-header'

export function ListDetailPage(): JSX.Element {
  const { t } = useTranslation()
  const params = useParams<{ listId: string }>()
  const listId = () => params.listId ?? ''
  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')

  const listQuery = createQuery({
    key: () => ['lists', 'detail', listId()] as const,
    enabled: () => listId().length > 0,
    fetcher: async () => listsApi.get(listId()),
  })

  const allListsQuery = createQuery({
    key: ['lists'] as const,
    fetcher: async () => listsApi.list(),
  })

  const statsQuery = createQuery({
    key: ['lists', 'stats'] as const,
    fetcher: async () => listsApi.stats(),
  })

  const bookmarksQuery = createInfiniteQuery({
    key: () => ['bookmarks', 'list', listId(), sortOrder()] as const,
    enabled: () => listId().length > 0,
    fetcher: async cursor =>
      listsApi.bookmarks(listId(), {
        cursor: cursor ?? undefined,
        limit: 30,
        sortOrder: sortOrder(),
      }),
    getNextCursor: last => last.nextCursor,
  })

  const childLists = createMemo(() => (allListsQuery.data()?.lists ?? []).filter(item => item.parentId === listId()))
  const bookmarks = createMemo(() => bookmarksQuery.pages().flatMap(page => page.bookmarks))

  return (
    <Show
      when={!listQuery.isLoading()}
      fallback={
        <div class="space-y-4">
          <Skeleton class="h-16 w-full rounded-[var(--radius-lg)]" />
          <Skeleton class="h-64 w-full rounded-[var(--radius-xl)]" />
        </div>
      }
    >
      <Show when={listQuery.data()} fallback={<Alert variant="danger">{t('public_lists.not_found_title')}</Alert>}>
        {list => (
          <div class="space-y-5">
            <BookmarksWorkspace
              headerSlot={
                <div class="space-y-4">
                  <ListHeader
                    list={list()}
                    itemCount={statsQuery.data()?.stats?.[list().id]}
                    onUpdated={() => {
                      void listQuery.refetch()
                      void bookmarksQuery.refetch()
                    }}
                  />
                  <Show when={childLists().length > 0}>
                    <div class="flex flex-wrap gap-2">
                      <For each={childLists()}>
                        {child => (
                          <A
                            href={`/dashboard/lists/${child.id}`}
                            class="inline-flex items-center gap-1.5 rounded-[var(--radius-lg)] border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:border-border-strong hover:bg-surface-hover"
                          >
                            <span>{child.icon}</span>
                            <span>{child.name}</span>
                            <Show when={statsQuery.data()?.stats?.[child.id] !== undefined}>
                              <Badge variant="secondary" class="text-[10px]">
                                {statsQuery.data()?.stats?.[child.id]}
                              </Badge>
                            </Show>
                          </A>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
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
              emptyIcon={<FolderKanban class="h-5 w-5" aria-hidden="true" />}
              emptyTitle={t('public_lists.empty_title')}
            />
          </div>
        )}
      </Show>
    </Show>
  )
}
