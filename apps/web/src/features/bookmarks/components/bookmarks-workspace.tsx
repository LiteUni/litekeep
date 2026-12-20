import type { ZBookmark, ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, onSettled, Show } from 'solid-js'
import { Alert, Button, EmptyState, PageHeader, Skeleton } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { localSettings } from '@/session'
import { getBookmarkRefreshMs } from '../shared/normalize'
import { BulkToolbar } from './bookmark-actions'
import { BookmarksGrid } from './bookmarks-grid'
import { EditorCard } from './editor-card'
import { SortOrderMenu } from './sort-order-menu'
import { ViewOptionsMenu } from './view-options-menu'

export interface BookmarksWorkspaceProps {
  title?: string
  description?: string
  icon?: JSX.Element
  headerSlot?: JSX.Element
  toolbarExtra?: JSX.Element
  bookmarks: ZBookmark[]
  isLoading: boolean
  error?: string | null
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  onLoadMore?: () => void
  onRetry?: () => void
  onChanged?: () => void
  sortOrder: ZSortOrder
  onSortOrderChange: (next: ZSortOrder) => void
  allowRelevance?: boolean
  allowNewItemCard?: boolean
  emptyTitle: string
  emptyDescription?: string
  emptyIcon?: JSX.Element
  emptyAction?: JSX.Element
}

export function BookmarksWorkspace(props: BookmarksWorkspaceProps): JSX.Element {
  const { t } = useTranslation()

  const pollIntervalMs = createMemo(() => {
    let minDelay: number | null = null
    for (const bookmark of props.bookmarks) {
      const delay = getBookmarkRefreshMs(bookmark)
      if (delay !== null && (minDelay === null || delay < minDelay)) {
        minDelay = delay
      }
    }
    return minDelay
  })

  let pollTimer: ReturnType<typeof setInterval> | undefined

  function clearPolling(): void {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer)
      pollTimer = undefined
    }
  }

  createEffect(pollIntervalMs, intervalMs => {
    clearPolling()
    if (intervalMs !== null && props.onRetry !== undefined) {
      pollTimer = setInterval(() => {
        props.onRetry?.()
      }, intervalMs)
    }
  })

  onSettled(() => clearPolling)

  const showNewCard = () => props.allowNewItemCard === true && localSettings().showNewItemCard

  return (
    <div class="space-y-5">
      <Show
        when={props.headerSlot}
        fallback={
          <PageHeader
            title={props.title ?? ''}
            description={props.description}
            icon={props.icon}
            actions={
              <div class="flex flex-wrap items-center gap-2">
                {props.toolbarExtra}
                <BulkToolbar bookmarks={props.bookmarks} />
                <SortOrderMenu
                  value={props.sortOrder}
                  onChange={props.onSortOrderChange}
                  allowRelevance={props.allowRelevance}
                />
                <ViewOptionsMenu allowNewItemToggle={props.allowNewItemCard} />
              </div>
            }
          />
        }
      >
        {customHeader => (
          <div class="space-y-4">
            {customHeader()}
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">{props.toolbarExtra}</div>
              <div class="flex flex-wrap items-center gap-2">
                <BulkToolbar bookmarks={props.bookmarks} />
                <SortOrderMenu
                  value={props.sortOrder}
                  onChange={props.onSortOrderChange}
                  allowRelevance={props.allowRelevance}
                />
                <ViewOptionsMenu allowNewItemToggle={props.allowNewItemCard} />
              </div>
            </div>
          </div>
        )}
      </Show>

      <Show when={props.error}>
        {message => (
          <Alert variant="danger">
            <div class="flex items-center justify-between gap-3">
              <span>{message()}</span>
              <Show when={props.onRetry !== undefined}>
                <Button size="xs" variant="outline" onClick={() => props.onRetry?.()}>
                  {t('actions.retry')}
                </Button>
              </Show>
            </div>
          </Alert>
        )}
      </Show>

      <Show
        when={!props.isLoading}
        fallback={
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton class="h-56 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-56 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-56 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={props.bookmarks.length > 0}
          fallback={
            <div class="space-y-4">
              <Show when={showNewCard()}>
                <EditorCard class="max-w-xl" />
              </Show>
              <EmptyState
                icon={props.emptyIcon}
                title={props.emptyTitle}
                description={props.emptyDescription}
                action={props.emptyAction}
              />
            </div>
          }
        >
          <BookmarksGrid
            bookmarks={props.bookmarks}
            showNewItemCard={showNewCard()}
            hasNextPage={props.hasNextPage}
            isFetchingNextPage={props.isFetchingNextPage}
            onLoadMore={props.onLoadMore}
            onChanged={props.onChanged}
          />
        </Show>
      </Show>
    </div>
  )
}
