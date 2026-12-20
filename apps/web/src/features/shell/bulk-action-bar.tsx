import type { JSX } from '@solidjs/web'
import { Archive, Star, Trash2, X } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { ApiError, bookmarksApi, invalidateQueries } from '@/api'
import { ActionButton, Button, ConfirmDialog, IconButton, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { clearBookmarkSelection, isBulkSelectionMode, selectedBookmarkIds } from '@/session'

export function BulkActionBar(): JSX.Element {
  const { t } = useTranslation()
  const [confirmOpen, setConfirmOpen] = createSignal(false)

  const count = () => selectedBookmarkIds().length

  async function refreshAll(): Promise<void> {
    invalidateQueries(['bookmarks'])
    invalidateQueries(['users', 'me', 'bookmark-counts'])
  }

  async function handleBulkArchive(): Promise<void> {
    const ids = selectedBookmarkIds()
    if (ids.length === 0) {
      return
    }
    try {
      await bookmarksApi.bulkUpdate({ bookmarkIds: ids, archived: true })
      toast.success(t('actions.archive'))
      clearBookmarkSelection()
      await refreshAll()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    }
  }

  async function handleBulkFavorite(): Promise<void> {
    const ids = selectedBookmarkIds()
    if (ids.length === 0) {
      return
    }
    try {
      await bookmarksApi.bulkUpdate({ bookmarkIds: ids, favourited: true })
      toast.success(t('actions.favorite'))
      clearBookmarkSelection()
      await refreshAll()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    }
  }

  async function handleBulkDelete(): Promise<void> {
    const ids = selectedBookmarkIds()
    if (ids.length === 0) {
      return
    }
    try {
      await bookmarksApi.bulkDelete(ids)
      toast.success(t('actions.delete'))
      clearBookmarkSelection()
      await refreshAll()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    }
  }

  return (
    <Show when={isBulkSelectionMode() && count() > 0}>
      <div
        role="region"
        aria-label={t('actions.bulk_edit')}
        class="fixed bottom-16 sm:bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-[var(--radius-xl)] border border-border bg-surface-elevated px-3.5 py-2 shadow-lg max-w-[calc(100vw-1.5rem)]"
      >
        <span class="px-1 text-xs font-semibold text-text tabular-nums whitespace-nowrap">
          {t('shell.selected_count', { count: count() })}
        </span>
        <ActionButton size="xs" variant="outline" onClick={handleBulkFavorite}>
          <Star class="h-3.5 w-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">{t('shell.bulk_favorite')}</span>
        </ActionButton>
        <ActionButton size="xs" variant="outline" onClick={handleBulkArchive}>
          <Archive class="h-3.5 w-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">{t('shell.bulk_archive')}</span>
        </ActionButton>
        <Button size="xs" variant="danger" onClick={() => setConfirmOpen(true)}>
          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
          <span class="hidden sm:inline">{t('actions.delete')}</span>
        </Button>
        <IconButton label={t('shell.bulk_clear')} size="xs" variant="ghost" onClick={clearBookmarkSelection}>
          <X class="h-3.5 w-3.5" aria-hidden="true" />
        </IconButton>
      </div>

      <ConfirmDialog
        open={confirmOpen()}
        onOpenChange={setConfirmOpen}
        destructive
        title={t('shell.bulk_delete')}
        description={t('shell.bulk_delete_confirm', { count: count() })}
        confirmLabel={t('actions.delete')}
        onConfirm={handleBulkDelete}
      />
    </Show>
  )
}
