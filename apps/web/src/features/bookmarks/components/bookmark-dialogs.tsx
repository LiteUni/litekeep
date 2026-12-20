import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { JSX } from '@solidjs/web'
import { Folder, Plus, Trash2 } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show, untrack } from 'solid-js'
import { bookmarksApi, createMutation, createQuery, listsApi, tagsApi } from '@/api'
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  MarkdownEditor,
  toast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { bulkAddBookmarksToList, bulkModifyTagOnBookmarks } from '../shared/bulk-mutations'
import { getBookmarkTitle, invalidateBookmarkQueries, showApiErrorToast, toDate } from '../shared/normalize'

function formatDateInputValue(value: Date | string | null | undefined): string {
  const parsed = toDate(value)
  if (!parsed) {
    return ''
  }
  return parsed.toISOString().slice(0, 10)
}

export function DeleteBookmarkDialog(props: {
  bookmark: ZBookmark | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}): JSX.Element {
  const { t } = useTranslation()

  async function handleConfirm(): Promise<void> {
    const item = props.bookmark
    if (!item) {
      return
    }
    try {
      await bookmarksApi.remove(item.id)
      toast.success(t('toasts.bookmarks.deleted'))
      invalidateBookmarkQueries()
      props.onDeleted?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  return (
    <ConfirmDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      destructive
      title={t('dialogs.bookmarks.delete_confirmation_title')}
      description={
        props.bookmark
          ? t('dialogs.bookmarks.delete_named_description', {
              title: getBookmarkTitle(props.bookmark, t('common.untitled')),
            })
          : t('dialogs.bookmarks.delete_confirmation_description')
      }
      confirmLabel={t('actions.delete')}
      onConfirm={handleConfirm}
    />
  )
}

export function EditBookmarkDialog(props: {
  bookmark: ZBookmark
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: (updated: ZBookmark) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [title, setTitle] = createSignal('')
  const [url, setUrl] = createSignal('')
  const [description, setDescription] = createSignal('')
  const [author, setAuthor] = createSignal('')
  const [publisher, setPublisher] = createSignal('')
  const [datePublished, setDatePublished] = createSignal('')
  const [note, setNote] = createSignal('')
  const [summary, setSummary] = createSignal('')

  createEffect(
    () => props.open,
    open => {
      if (!open) {
        return
      }
      const b = untrack(() => props.bookmark)
      setTitle(b.title ?? (b.content.type === 'link' ? (b.content.title ?? '') : ''))
      setUrl(b.content.type === 'link' ? b.content.url : '')
      setDescription(b.content.type === 'link' ? (b.content.description ?? '') : '')
      setAuthor(b.content.type === 'link' ? (b.content.author ?? '') : '')
      setPublisher(b.content.type === 'link' ? (b.content.publisher ?? '') : '')
      setDatePublished(b.content.type === 'link' ? formatDateInputValue(b.content.datePublished) : '')
      setNote(b.note ?? '')
      setSummary(b.summary ?? '')
    },
  )

  const saveMutation = createMutation({
    mutationFn: async () => {
      const payload: Parameters<typeof bookmarksApi.update>[1] = {
        title: title().trim().length > 0 ? title().trim() : null,
        note: note(),
        summary: summary().trim().length > 0 ? summary().trim() : null,
      }
      if (props.bookmark.content.type === 'link') {
        const cleanUrl = url().trim()
        if (cleanUrl.length > 0 && cleanUrl !== props.bookmark.content.url) {
          payload.url = cleanUrl
        }
        payload.description = description().trim().length > 0 ? description().trim() : null
        payload.author = author().trim().length > 0 ? author().trim() : null
        payload.publisher = publisher().trim().length > 0 ? publisher().trim() : null
        payload.datePublished = datePublished().length > 0 ? new Date(datePublished()) : null
      }
      return bookmarksApi.update(props.bookmark.id, payload)
    },
    onSuccess: updated => {
      toast.success(t('toasts.bookmarks.updated'))
      invalidateBookmarkQueries()
      props.onOpenChange(false)
      props.onSaved?.(updated)
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault()
    void saveMutation.mutateAsync(undefined)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('bookmark_editor.title')}</DialogTitle>
          <DialogDescription>{t('bookmark_editor.subtitle')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} class="mt-4 space-y-3.5">
          <div class="space-y-1">
            <label for="bm-edit-title" class="block text-sm font-medium text-text">
              {t('common.title')}
            </label>
            <input
              id="bm-edit-title"
              type="text"
              value={title()}
              onInput={event => setTitle(event.currentTarget.value)}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>

          <Show when={props.bookmark.content.type === 'link'}>
            <div class="space-y-1">
              <label for="bm-edit-url" class="block text-sm font-medium text-text">
                {t('common.url')}
              </label>
              <input
                id="bm-edit-url"
                type="url"
                value={url()}
                onInput={event => setUrl(event.currentTarget.value)}
                class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
              />
            </div>

            <div class="grid gap-3 sm:grid-cols-3">
              <div class="space-y-1">
                <label for="bm-edit-author" class="block text-xs font-medium text-text-muted">
                  {t('bookmark_editor.author')}
                </label>
                <input
                  id="bm-edit-author"
                  type="text"
                  value={author()}
                  onInput={event => setAuthor(event.currentTarget.value)}
                  class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
                />
              </div>
              <div class="space-y-1">
                <label for="bm-edit-publisher" class="block text-xs font-medium text-text-muted">
                  {t('bookmark_editor.publisher')}
                </label>
                <input
                  id="bm-edit-publisher"
                  type="text"
                  value={publisher()}
                  onInput={event => setPublisher(event.currentTarget.value)}
                  class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
                />
              </div>
              <div class="space-y-1">
                <label for="bm-edit-date" class="block text-xs font-medium text-text-muted">
                  {t('bookmark_editor.date_published')}
                </label>
                <input
                  id="bm-edit-date"
                  type="date"
                  value={datePublished()}
                  onInput={event => setDatePublished(event.currentTarget.value)}
                  class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <div class="space-y-1">
              <label for="bm-edit-desc" class="block text-sm font-medium text-text">
                {t('common.description')}
              </label>
              <textarea
                id="bm-edit-desc"
                rows={2}
                value={description()}
                onInput={event => setDescription(event.currentTarget.value)}
                class="lk-field-input w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
              />
              <p class="text-xs text-text-muted">{t('bookmark_editor.description_help')}</p>
            </div>
          </Show>

          <div class="space-y-1">
            <label for="bm-edit-note" class="block text-sm font-medium text-text">
              {t('common.note')}
            </label>
            <textarea
              id="bm-edit-note"
              rows={3}
              value={note()}
              onInput={event => setNote(event.currentTarget.value)}
              class="lk-field-input w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
            />
            <p class="text-xs text-text-muted">{t('bookmark_editor.note_help')}</p>
          </div>

          <div class="space-y-1">
            <label for="bm-edit-summary" class="block text-sm font-medium text-text">
              {t('common.summary')}
            </label>
            <textarea
              id="bm-edit-summary"
              rows={2}
              value={summary()}
              onInput={event => setSummary(event.currentTarget.value)}
              class="lk-field-input w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
            />
            <p class="text-xs text-text-muted">{t('bookmark_editor.summary_help')}</p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={saveMutation.isPending()}>
              {t('bookmark_editor.save_changes')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TextNoteEditorDialog(props: {
  bookmark: ZBookmark
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: (updated: ZBookmark) => void
}): JSX.Element {
  const { t } = useTranslation()
  const isTextBookmark = () => props.bookmark.content.type === 'text'
  const [title, setTitle] = createSignal('')
  const [body, setBody] = createSignal('')

  createEffect(
    () => props.open,
    open => {
      if (!open) {
        return
      }
      const b = untrack(() => props.bookmark)
      setTitle(b.title ?? '')
      setBody(b.content.type === 'text' ? b.content.text : (b.note ?? ''))
    },
  )

  const saveMutation = createMutation({
    mutationFn: async () =>
      bookmarksApi.update(
        props.bookmark.id,
        isTextBookmark() ? { title: title().trim() || null, text: body() } : { note: body() },
      ),
    onSuccess: updated => {
      toast.success(t('toasts.bookmarks.note_updated'))
      invalidateBookmarkQueries()
      props.onOpenChange(false)
      props.onSaved?.(updated)
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('actions.edit_note')}</DialogTitle>
        </DialogHeader>
        <div class="mt-4 space-y-3">
          <Show when={isTextBookmark()}>
            <div class="space-y-1">
              <label for="text-bm-title" class="block text-sm font-medium text-text">
                {t('preview.note_title_label')}
              </label>
              <input
                id="text-bm-title"
                type="text"
                value={title()}
                onInput={event => setTitle(event.currentTarget.value)}
                class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
              />
            </div>
          </Show>
          <MarkdownEditor value={body()} onChange={setBody} minRows={10} placeholder={t('preview.note_placeholder')} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('actions.cancel')}
          </Button>
          <Button loading={saveMutation.isPending()} onClick={() => void saveMutation.mutateAsync(undefined)}>
            {t('actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ManageListsDialog(props: {
  bookmarkId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [filter, setFilter] = createSignal('')

  const allListsQuery = createQuery({
    key: ['lists'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.list(),
  })

  const memberListsQuery = createQuery({
    key: () => ['bookmarks', props.bookmarkId, 'lists'] as const,
    enabled: () => props.open,
    fetcher: async () => bookmarksApi.lists(props.bookmarkId),
  })

  const memberIds = createMemo(() => new Set((memberListsQuery.data()?.lists ?? []).map(item => item.id)))

  const manualLists = createMemo(() => {
    const query = filter().trim().toLowerCase()
    return (allListsQuery.data()?.lists ?? [])
      .filter(item => item.type === 'manual' && item.userRole !== 'viewer')
      .filter(item => query.length === 0 || item.name.toLowerCase().includes(query))
  })

  async function toggleMembership(list: ZBookmarkList, checked: boolean): Promise<void> {
    try {
      if (checked) {
        await listsApi.addBookmark(list.id, props.bookmarkId)
      } else {
        await listsApi.removeBookmark(list.id, props.bookmarkId)
      }
      invalidateBookmarkQueries()
      void memberListsQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('actions.manage_lists')}</DialogTitle>
        </DialogHeader>
        <div class="mt-4 space-y-3">
          <input
            type="search"
            value={filter()}
            onInput={event => setFilter(event.currentTarget.value)}
            placeholder={t('preview.lists_search')}
            aria-label={t('preview.lists_search')}
            class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
          />
          <div class="max-h-64 space-y-1 overflow-y-auto pe-1">
            <Show
              when={manualLists().length > 0}
              fallback={<p class="py-6 text-center text-sm text-text-muted">{t('preview.lists_none_found')}</p>}
            >
              <For each={manualLists()}>
                {list => (
                  <div class="flex items-center justify-between rounded-[var(--radius-md)] px-2.5 py-2 hover:bg-surface-hover">
                    <Checkbox
                      checked={memberIds().has(list.id)}
                      onChange={checked => void toggleMembership(list, checked)}
                      label={`${list.icon} ${list.name}`}
                      containerClass="flex-1"
                    />
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('actions.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BulkManageListsDialog(props: {
  bookmarkIds: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onCompleted?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [filter, setFilter] = createSignal('')
  const [pendingListId, setPendingListId] = createSignal<string | null>(null)

  const allListsQuery = createQuery({
    key: ['lists'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.list(),
  })

  const manualLists = createMemo(() => {
    const query = filter().trim().toLowerCase()
    return (allListsQuery.data()?.lists ?? [])
      .filter(item => item.type === 'manual' && item.userRole !== 'viewer')
      .filter(item => query.length === 0 || item.name.toLowerCase().includes(query))
  })

  async function handlePickList(list: ZBookmarkList): Promise<void> {
    if (pendingListId() !== null || props.bookmarkIds.length === 0) {
      return
    }
    setPendingListId(list.id)
    try {
      const count = await bulkAddBookmarksToList(props.bookmarkIds, list.id)
      toast.success(t('toasts.bookmarks.bulk_added_to_list', { count }))
      props.onOpenChange(false)
      props.onCompleted?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setPendingListId(null)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('dialogs.bookmarks.bulk_add_to_list_title', { count: props.bookmarkIds.length })}
          </DialogTitle>
        </DialogHeader>
        <div class="mt-4 space-y-3">
          <input
            type="search"
            value={filter()}
            onInput={event => setFilter(event.currentTarget.value)}
            placeholder={t('preview.lists_search')}
            aria-label={t('preview.lists_search')}
            class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
          />
          <div class="max-h-64 space-y-1 overflow-y-auto">
            <Show
              when={manualLists().length > 0}
              fallback={<p class="py-6 text-center text-sm text-text-muted">{t('preview.lists_none_found')}</p>}
            >
              <For each={manualLists()}>
                {list => (
                  <button
                    type="button"
                    disabled={pendingListId() !== null}
                    onClick={() => void handlePickList(list)}
                    class="flex w-full items-center justify-between rounded-[var(--radius-md)] px-3 py-2 text-start text-sm hover:bg-surface-hover transition-colors disabled:opacity-50"
                  >
                    <span class="flex items-center gap-2 truncate">
                      <span>{list.icon}</span>
                      <span class="truncate font-medium text-text">{list.name}</span>
                    </span>
                    <Show
                      when={pendingListId() !== list.id}
                      fallback={<span class="text-xs text-text-muted">{t('preview.saving')}</span>}
                    >
                      <Folder class="h-4 w-4 text-text-muted" aria-hidden="true" />
                    </Show>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('actions.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BulkTagDialog(props: {
  bookmarks: ZBookmark[]
  open: boolean
  onOpenChange: (open: boolean) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [newTag, setNewTag] = createSignal('')
  const [working, setWorking] = createSignal(false)

  const allTagsQuery = createQuery({
    key: ['tags', 'bulk-picker'] as const,
    enabled: () => props.open,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const tagCounts = createMemo(() => {
    const map = new Map<string, { name: string; count: number }>()
    for (const bookmark of props.bookmarks) {
      for (const tag of bookmark.tags) {
        const entry = map.get(tag.name)
        if (entry) {
          entry.count += 1
        } else {
          map.set(tag.name, { name: tag.name, count: 1 })
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  })

  const suggestions = createMemo(() => {
    const query = newTag().trim().toLowerCase()
    return (allTagsQuery.data()?.tags ?? [])
      .filter(tag => query.length === 0 || tag.name.toLowerCase().includes(query))
      .slice(0, 12)
  })

  async function runBulkTag(tagName: string, action: 'add' | 'remove'): Promise<void> {
    if (working() || props.bookmarks.length === 0) {
      return
    }
    setWorking(true)
    try {
      const ids = props.bookmarks.map(item => item.id)
      await bulkModifyTagOnBookmarks(ids, tagName, action)
      toast.success(
        action === 'add'
          ? t('toasts.bookmarks.bulk_tag_added', { tag: tagName, count: ids.length })
          : t('toasts.bookmarks.bulk_tag_removed', { tag: tagName, count: ids.length }),
      )
      setNewTag('')
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setWorking(false)
    }
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault()
    const clean = newTag().trim()
    if (clean.length > 0) {
      void runBulkTag(clean, 'add')
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('dialogs.bookmarks.bulk_edit_tags_title', { count: props.bookmarks.length })}</DialogTitle>
        </DialogHeader>
        <div class="mt-4 space-y-4">
          <div class="space-y-2">
            <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {t('dialogs.bookmarks.bulk_tags_of_selection')}
            </p>
            <Show
              when={tagCounts().length > 0}
              fallback={<p class="text-sm text-text-muted">{t('dialogs.bookmarks.bulk_tags_none')}</p>}
            >
              <div class="flex flex-wrap gap-2">
                <For each={tagCounts()}>
                  {item => (
                    <div class="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-muted px-2.5 py-1 text-xs">
                      <span class="font-medium text-text">#{item.name}</span>
                      <Badge variant="secondary" class="px-1.5 py-0 text-[10px]">
                        {t('dialogs.bookmarks.bulk_tag_count', {
                          count: item.count,
                          total: props.bookmarks.length,
                        })}
                      </Badge>
                      <Show when={item.count < props.bookmarks.length}>
                        <button
                          type="button"
                          disabled={working()}
                          title={t('dialogs.bookmarks.bulk_tag_add_to_all', { name: item.name })}
                          onClick={() => void runBulkTag(item.name, 'add')}
                          class="rounded-full p-0.5 text-accent hover:bg-surface-hover"
                        >
                          <Plus class="h-3 w-3" aria-hidden="true" />
                        </button>
                      </Show>
                      <button
                        type="button"
                        disabled={working()}
                        aria-label={t('tags.remove_named', { name: item.name })}
                        onClick={() => void runBulkTag(item.name, 'remove')}
                        class="rounded-full p-0.5 text-danger hover:bg-surface-hover"
                      >
                        <Trash2 class="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <form onSubmit={handleSubmit} class="flex items-center gap-2">
            <input
              type="text"
              value={newTag()}
              onInput={event => setNewTag(event.currentTarget.value)}
              placeholder={t('tags.search_or_create_placeholder')}
              aria-label={t('tags.search_or_create_placeholder')}
              class="lk-field-input h-9 flex-1 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
            <Button type="submit" size="sm" loading={working()} disabled={newTag().trim().length === 0}>
              {t('actions.add')}
            </Button>
          </form>

          <Show when={suggestions().length > 0}>
            <div class="flex flex-wrap gap-1.5">
              <For each={suggestions()}>
                {tag => (
                  <button
                    type="button"
                    disabled={working()}
                    onClick={() => void runBulkTag(tag.name, 'add')}
                    class="rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-text-muted hover:border-accent hover:text-text"
                  >
                    + {tag.name}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t('actions.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
