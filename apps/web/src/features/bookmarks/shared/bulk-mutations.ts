import { bookmarksApi, listsApi } from '@/api'
import { toast } from '@/components/ui'
import { invalidateBookmarkQueries, showApiErrorToast } from './normalize'

export async function setBookmarkArchivedWithUndo(
  bookmarkId: string,
  archived: boolean,
  labels: {
    archivedToast: string
    restoredToast: string
    undoLabel: string
    errorFallback: string
  },
): Promise<void> {
  try {
    await bookmarksApi.update(bookmarkId, { archived })
    invalidateBookmarkQueries()
    toast.success(archived ? labels.archivedToast : labels.restoredToast, {
      action: {
        label: labels.undoLabel,
        onClick: async () => {
          try {
            await bookmarksApi.update(bookmarkId, { archived: !archived })
            invalidateBookmarkQueries()
          } catch (err) {
            showApiErrorToast(err, labels.errorFallback)
          }
        },
      },
    })
  } catch (err) {
    showApiErrorToast(err, labels.errorFallback)
  }
}

export async function bulkAddBookmarksToList(bookmarkIds: string[], listId: string): Promise<number> {
  await Promise.all(bookmarkIds.map(async bookmarkId => listsApi.addBookmark(listId, bookmarkId)))
  invalidateBookmarkQueries()
  return bookmarkIds.length
}

export async function bulkModifyTagOnBookmarks(
  bookmarkIds: string[],
  tagName: string,
  action: 'add' | 'remove',
): Promise<void> {
  const tagPayload = [{ tagName, attachedBy: 'human' as const }]
  await Promise.all(
    bookmarkIds.map(async bookmarkId =>
      action === 'add' ? bookmarksApi.addTags(bookmarkId, tagPayload) : bookmarksApi.removeTags(bookmarkId, tagPayload),
    ),
  )
  invalidateBookmarkQueries()
}
