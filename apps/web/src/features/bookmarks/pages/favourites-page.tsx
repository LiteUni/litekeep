import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { Star } from '@lucide/solid'
import { createMemo, createSignal } from 'solid-js'
import { bookmarksApi, createInfiniteQuery } from '@/api'
import { Switch } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { BookmarksWorkspace } from '../components/bookmarks-workspace'
import { getErrorMessage } from '../shared/normalize'

export function FavouritesPage(): JSX.Element {
  const { t } = useTranslation()
  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')
  const [showArchived, setShowArchived] = createSignal(false)

  const query = createInfiniteQuery({
    key: () => ['bookmarks', 'favourites', sortOrder(), showArchived()] as const,
    fetcher: async (cursor, signal) =>
      bookmarksApi.list(
        {
          favourited: true,
          archived: showArchived() ? undefined : false,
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
      title={t('lists.favourites')}
      description={t('lists.favourites_description')}
      icon={<Star class="h-4 w-4" aria-hidden="true" />}
      toolbarExtra={
        <Switch label={t('actions.toggle_show_archived')} checked={showArchived()} onChange={setShowArchived} />
      }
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
      emptyIcon={<Star class="h-5 w-5" aria-hidden="true" />}
      emptyTitle={t('lists.favourites')}
      emptyDescription={t('lists.favourites_description')}
    />
  )
}
