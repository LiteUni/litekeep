import type { JSX } from '@solidjs/web'
import { FolderPlus, X } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { bookmarksApi, createQuery, listsApi } from '@/api'
import { Button, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A } from '@/router'
import { ManageListsDialog } from '../components/bookmark-dialogs'
import { invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'

export function BookmarkListsField(props: { bookmarkId: string }): JSX.Element {
  const { t } = useTranslation()
  const [manageOpen, setManageOpen] = createSignal(false)

  const listsQuery = createQuery({
    key: () => ['bookmarks', props.bookmarkId, 'lists'] as const,
    fetcher: async () => bookmarksApi.lists(props.bookmarkId),
  })

  async function removeFromList(listId: string): Promise<void> {
    try {
      await listsApi.removeBookmark(listId, props.bookmarkId)
      toast.success(t('toasts.bookmarks.delete_from_list'))
      invalidateBookmarkQueries()
      void listsQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.lists')}</span>
        <Button size="xs" variant="ghost" onClick={() => setManageOpen(true)}>
          <FolderPlus class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('preview.lists_add')}</span>
        </Button>
      </div>

      <Show
        when={(listsQuery.data()?.lists ?? []).length > 0}
        fallback={<p class="text-xs text-text-muted">{t('search.is_not_in_any_list')}</p>}
      >
        <div class="flex flex-wrap gap-1.5">
          <For each={listsQuery.data()?.lists ?? []}>
            {list => (
              <span class="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs text-text">
                <A href={`/dashboard/lists/${list.id}`} class="inline-flex items-center gap-1 hover:underline">
                  <span>{list.icon}</span>
                  <span>{list.name}</span>
                </A>
                <Show when={list.type === 'manual' && list.userRole !== 'viewer'}>
                  <button
                    type="button"
                    aria-label={t('actions.remove_from_list')}
                    onClick={() => void removeFromList(list.id)}
                    class="rounded-full p-0.5 text-text-muted hover:bg-surface-hover hover:text-text"
                  >
                    <X class="h-3 w-3" aria-hidden="true" />
                  </button>
                </Show>
              </span>
            )}
          </For>
        </div>
      </Show>

      <ManageListsDialog
        bookmarkId={props.bookmarkId}
        open={manageOpen()}
        onOpenChange={open => {
          setManageOpen(open)
          if (!open) {
            void listsQuery.refetch()
          }
        }}
      />
    </div>
  )
}
