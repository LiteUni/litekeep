import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { Bookmark } from '@lucide/solid'
import { createMemo, createSignal } from 'solid-js'
import { bookmarksApi, createInfiniteQuery } from '@/api'
import { useTranslation } from '@/i18n/i18n'
import { BookmarksWorkspace } from '../components/bookmarks-workspace'
import { getErrorMessage } from '../shared/normalize'

export function BookmarksHomePage(): JSX.Element {
  const { t } = useTranslation()
  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')

  const query = createInfiniteQuery({
    key: () => ['bookmarks', 'home', sortOrder()] as const,
    fetcher: async (cursor, signal) =>
      bookmarksApi.list(
        {
          archived: false,
          sortOrder: sortOrder(),
          cursor: cursor ?? undefined,
          limit: 30,
          includeContent: true,
        },
        signal,
      ),
    getNextCursor: last => last.nextCursor,
  })

  const bookmarks = createMemo(() => query.pages().flatMap(page => page.bookmarks))

  return (
    <BookmarksWorkspace
      title={t('shell.all_bookmarks')}
      icon={<Bookmark class="h-4 w-4" aria-hidden="true" />}
      bookmarks={bookmarks()}
      isLoading={query.isLoading()}
      error={getErrorMessage(query.error())}
      hasNextPage={query.hasNextPage()}
      isFetchingNextPage={query.isFetchingNextPage()}
      onLoadMore={() => void query.fetchNextPage()}
      onRetry={() => void query.refetch()}
      onChanged={() => void query.refetch()}
      sortOrder={sortOrder()}
      onSortOrderChange={setSortOrder}
      allowNewItemCard
      emptyIcon={<Bookmark class="h-5 w-5" aria-hidden="true" />}
      emptyTitle={t('banners.no_bookmarks.title')}
      emptyDescription={t('banners.no_bookmarks.description')}
    />
  )
}
