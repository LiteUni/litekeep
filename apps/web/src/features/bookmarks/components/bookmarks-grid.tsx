import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { bookmarksApi } from '@/api'
import { Button } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { useNavigate } from '@/router'
import {
  clearBookmarkSelection,
  isBulkSelectionMode,
  localSettings,
  selectBookmarks,
  toggleBookmarkSelection,
} from '@/session'
import { setBookmarkArchivedWithUndo } from '../shared/bulk-mutations'
import { invalidateBookmarkQueries, isEditableTarget, showApiErrorToast } from '../shared/normalize'
import { BookmarkCard } from './bookmark-card'
import { DeleteBookmarkDialog } from './bookmark-dialogs'
import { EditorCard } from './editor-card'

const gridColumnClasses: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
  5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5',
}

export interface BookmarksGridProps {
  bookmarks: ZBookmark[]
  showNewItemCard?: boolean
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  onLoadMore?: () => void
  onChanged?: () => void
}

export function BookmarksGrid(props: BookmarksGridProps): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [focusedIndex, setFocusedIndex] = createSignal(-1)
  const [deleteTarget, setDeleteTarget] = createSignal<ZBookmark | null>(null)
  const [viewportCols, setViewportCols] = createSignal(3)
  let sentinelRef: HTMLDivElement | undefined

  const settings = () => localSettings()

  function computeEffectiveMasonryCols(desiredCols: number): number {
    if (typeof window === 'undefined') {
      return desiredCols
    }
    const width = window.innerWidth
    if (width < 640) {
      return 1
    }
    if (width < 1024) {
      return Math.min(2, desiredCols)
    }
    if (width < 1280) {
      return Math.min(3, desiredCols)
    }
    return desiredCols
  }

  createEffect(
    () => settings().gridColumns,
    cols => {
      setViewportCols(computeEffectiveMasonryCols(cols))
    },
  )

  function computeNavigationIndex(
    key: string,
    rawKey: string,
    current: number,
    total: number,
    cols: number,
  ): number | null {
    if (key === 'j' || rawKey === 'ArrowDown') {
      return Math.min(total - 1, Math.max(0, current + (cols > 1 && key === 'j' ? 1 : cols)))
    }
    if (key === 'k' || rawKey === 'ArrowUp') {
      return Math.max(0, current <= 0 ? 0 : current - (cols > 1 && key === 'k' ? 1 : cols))
    }
    if (key === 'l' || rawKey === 'ArrowRight') {
      return Math.min(total - 1, Math.max(0, current + 1))
    }
    if (key === 'h' || rawKey === 'ArrowLeft') {
      return Math.max(0, current <= 0 ? 0 : current - 1)
    }
    return null
  }

  function runActiveBookmarkShortcut(event: KeyboardEvent, active: ZBookmark): boolean {
    const key = event.key.toLowerCase()
    if (key === 'o' || event.key === 'Enter') {
      navigate(`/dashboard/bookmarks/${active.id}`)
      return true
    }
    if (key === 'x') {
      toggleBookmarkSelection(active.id)
      return true
    }
    if (key === 'f') {
      void bookmarksApi
        .update(active.id, { favourited: !active.favourited })
        .then(() => {
          invalidateBookmarkQueries()
          props.onChanged?.()
        })
        .catch(err => showApiErrorToast(err, t('common.something_went_wrong')))
      return true
    }
    if (key === 'a') {
      void setBookmarkArchivedWithUndo(active.id, !active.archived, {
        archivedToast: t('toasts.bookmarks.archived'),
        restoredToast: t('toasts.bookmarks.restored'),
        undoLabel: t('actions.undo'),
        errorFallback: t('common.something_went_wrong'),
      })
      return true
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      setDeleteTarget(active)
      return true
    }
    return false
  }

  onSettled(() => {
    function handleResize(): void {
      setViewportCols(computeEffectiveMasonryCols(settings().gridColumns))
    }

    function handleSelectAllShortcut(event: KeyboardEvent): boolean {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'a') {
        return false
      }
      if (isBulkSelectionMode() && props.bookmarks.length > 0) {
        event.preventDefault()
        selectBookmarks(props.bookmarks.map(item => item.id))
      }
      return true
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (isEditableTarget(event.target) || document.querySelector('dialog[open]') !== null) {
        return
      }
      if (handleSelectAllShortcut(event) || props.bookmarks.length === 0) {
        return
      }
      if (event.key === 'Escape') {
        setFocusedIndex(-1)
        clearBookmarkSelection()
        return
      }
      const cols = settings().gridLayout === 'list' || settings().gridLayout === 'compact' ? 1 : viewportCols()
      const nextIndex = computeNavigationIndex(
        event.key.toLowerCase(),
        event.key,
        focusedIndex(),
        props.bookmarks.length,
        cols,
      )
      if (nextIndex !== null) {
        event.preventDefault()
        setFocusedIndex(nextIndex)
        return
      }
      const active = props.bookmarks[focusedIndex()]
      if (active !== undefined && runActiveBookmarkShortcut(event, active)) {
        event.preventDefault()
      }
    }

    window.addEventListener('resize', handleResize)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('resize', handleResize)
      document.removeEventListener('keydown', handleKeyDown)
    }
  })

  onSettled(() => {
    if (typeof IntersectionObserver !== 'function' || !sentinelRef) {
      return undefined
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting) && props.hasNextPage && !props.isFetchingNextPage) {
          props.onLoadMore?.()
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(sentinelRef)
    return () => observer.disconnect()
  })

  const masonryColumns = createMemo(() => {
    const colCount = Math.max(1, viewportCols())
    const cols: { bookmark: ZBookmark; flatIndex: number }[][] = Array.from({ length: colCount }, () => [])
    const offset = props.showNewItemCard === true ? 1 : 0
    props.bookmarks.forEach((bookmark, index) => {
      const targetCol = (index + offset) % colCount
      cols[targetCol]?.push({ bookmark, flatIndex: index })
    })
    return cols
  })

  const columnCountClass = () => gridColumnClasses[settings().gridColumns] ?? gridColumnClasses[3]

  return (
    <div class="space-y-6">
      <Show
        when={settings().gridLayout === 'masonry'}
        fallback={
          <div
            class={cn(
              'grid',
              settings().gridLayout === 'compact'
                ? 'grid-cols-1 gap-1.5'
                : settings().gridLayout === 'list'
                  ? 'grid-cols-1 gap-3'
                  : cn('gap-4', columnCountClass()),
            )}
          >
            <Show when={props.showNewItemCard === true}>
              <EditorCard />
            </Show>
            <For each={props.bookmarks} keyed={bookmark => bookmark.id}>
              {(bookmark, index) => (
                <BookmarkCard
                  bookmark={bookmark()}
                  layout={settings().gridLayout}
                  focused={focusedIndex() === index()}
                  onFocus={() => setFocusedIndex(index())}
                  onDeleted={props.onChanged}
                  onUpdated={() => props.onChanged?.()}
                />
              )}
            </For>
          </div>
        }
      >
        <div
          class="grid items-start gap-4"
          style={{ 'grid-template-columns': `repeat(${viewportCols()}, minmax(0, 1fr))` }}
        >
          <For each={masonryColumns()} keyed={false}>
            {(columnItems, colIdx) => (
              <div class="flex min-w-0 flex-col gap-4">
                <Show when={colIdx === 0 && props.showNewItemCard === true}>
                  <EditorCard />
                </Show>
                <For each={columnItems()} keyed={entry => entry.bookmark.id}>
                  {entry => (
                    <BookmarkCard
                      bookmark={entry().bookmark}
                      layout="masonry"
                      focused={focusedIndex() === entry().flatIndex}
                      onFocus={() => setFocusedIndex(entry().flatIndex)}
                      onDeleted={props.onChanged}
                      onUpdated={() => props.onChanged?.()}
                    />
                  )}
                </For>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={props.hasNextPage === true}>
        <div
          ref={el => {
            sentinelRef = el
          }}
          class="flex justify-center pt-2"
        >
          <Button variant="outline" loading={props.isFetchingNextPage} onClick={() => props.onLoadMore?.()}>
            {t('actions.load_more')}
          </Button>
        </div>
      </Show>

      <DeleteBookmarkDialog
        bookmark={deleteTarget()}
        open={deleteTarget() !== null}
        onOpenChange={open => {
          if (!open) {
            setDeleteTarget(null)
          }
        }}
        onDeleted={props.onChanged}
      />
    </div>
  )
}
