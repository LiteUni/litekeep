import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { Plus, Sparkles, X } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { bookmarksApi, createMutation, createQuery, tagsApi } from '@/api'
import { Badge, Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { A } from '@/router'
import { invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'

export type BookmarkTagItem = ZBookmark['tags'][number]
type TagAttachmentMode = BookmarkTagItem['attachedBy']

export interface TagListProps {
  tags: BookmarkTagItem[]
  maxVisible?: number
  removable?: boolean
  onRemoveTag?: (tag: BookmarkTagItem) => void
  onTagClick?: (tag: BookmarkTagItem) => void
  class?: string
}

export function TagList(props: TagListProps): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = createSignal(false)

  const visibleTags = createMemo(() => {
    const max = props.maxVisible
    if (max === undefined || expanded() || props.tags.length <= max) {
      return props.tags
    }
    return props.tags.slice(0, max)
  })

  const hiddenCount = () => {
    const max = props.maxVisible
    if (max === undefined || expanded() || props.tags.length <= max) {
      return 0
    }
    return props.tags.length - max
  }

  return (
    <Show when={props.tags.length > 0}>
      <div class={cn('flex flex-wrap items-center gap-1', props.class)}>
        <For each={visibleTags()}>
          {tag => (
            <span
              class={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                tag.attachedBy === 'ai'
                  ? 'border-accent/25 bg-accent-soft text-accent'
                  : 'border-border bg-surface-muted text-text-muted',
              )}
            >
              <Show when={tag.attachedBy === 'ai'}>
                <Sparkles class="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              </Show>
              <Show
                when={props.onTagClick !== undefined}
                fallback={
                  <A
                    href={`/dashboard/tags/${tag.id}`}
                    onClick={event => event.stopPropagation()}
                    class="max-w-32 truncate hover:underline"
                  >
                    #{tag.name}
                  </A>
                }
              >
                <button
                  type="button"
                  onClick={event => {
                    event.stopPropagation()
                    props.onTagClick?.(tag)
                  }}
                  class="max-w-32 truncate hover:underline"
                >
                  #{tag.name}
                </button>
              </Show>
              <Show when={props.removable === true && props.onRemoveTag !== undefined}>
                <button
                  type="button"
                  aria-label={t('tags.remove_named', { name: tag.name })}
                  onClick={event => {
                    event.stopPropagation()
                    props.onRemoveTag?.(tag)
                  }}
                  class="ms-0.5 rounded-full p-0.5 hover:bg-surface-hover"
                >
                  <X class="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </Show>
            </span>
          )}
        </For>
        <Show when={hiddenCount() > 0}>
          <button
            type="button"
            onClick={event => {
              event.stopPropagation()
              setExpanded(true)
            }}
            class="rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-text-muted hover:bg-surface-hover"
          >
            +{hiddenCount()}
          </button>
        </Show>
      </div>
    </Show>
  )
}

export interface BookmarkTagsEditorProps {
  bookmarkId: string
  tags: BookmarkTagItem[]
  onUpdated?: () => void
}

export function BookmarkTagsEditor(props: BookmarkTagsEditorProps): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = createSignal('')

  const allTagsQuery = createQuery({
    key: ['tags', 'picker'] as const,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const addMutation = createMutation({
    mutationFn: async (input: { tagName?: string; tagId?: string; attachedBy?: TagAttachmentMode }) =>
      bookmarksApi.addTags(props.bookmarkId, [
        {
          tagId: input.tagId,
          tagName: input.tagName,
          attachedBy: input.attachedBy ?? 'human',
        },
      ]),
    onSuccess: () => {
      invalidateBookmarkQueries()
      props.onUpdated?.()
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  const removeMutation = createMutation({
    mutationFn: async (tag: BookmarkTagItem) =>
      bookmarksApi.removeTags(props.bookmarkId, [
        {
          tagId: tag.id,
          tagName: tag.name,
          attachedBy: tag.attachedBy,
        },
      ]),
    onSuccess: () => {
      invalidateBookmarkQueries()
      props.onUpdated?.()
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  const attachedIds = createMemo(() => new Set(props.tags.map(item => item.id)))

  const suggestions = createMemo(() => {
    const query = search().trim().toLowerCase()
    const attached = attachedIds()
    return (allTagsQuery.data()?.tags ?? [])
      .filter(tag => !attached.has(tag.id))
      .filter(tag => query.length === 0 || tag.name.toLowerCase().includes(query))
      .slice(0, 16)
  })

  const exactMatchExists = createMemo(() => {
    const query = search().trim().toLowerCase()
    if (query.length === 0) {
      return true
    }
    const existing = allTagsQuery.data()?.tags ?? []
    return (
      props.tags.some(item => item.name.toLowerCase() === query) ||
      existing.some(item => item.name.toLowerCase() === query)
    )
  })

  function handleAddTyped(event: SubmitEvent): void {
    event.preventDefault()
    const clean = search().trim()
    if (clean.length === 0 || addMutation.isPending()) {
      return
    }
    void addMutation.mutateAsync({ tagName: clean, attachedBy: 'human' }).then(() => {
      setSearch('')
    })
  }

  return (
    <div class="space-y-3">
      <Show when={props.tags.length > 0} fallback={<p class="text-xs text-text-muted">{t('search.has_no_tags')}</p>}>
        <TagList tags={props.tags} removable onRemoveTag={tag => void removeMutation.mutateAsync(tag)} />
      </Show>

      <form onSubmit={handleAddTyped} class="flex items-center gap-2">
        <input
          type="text"
          value={search()}
          onInput={event => setSearch(event.currentTarget.value)}
          placeholder={t('tags.search_or_create_placeholder')}
          aria-label={t('tags.search_or_create_placeholder')}
          class="lk-field-input h-8 flex-1 rounded-[var(--radius-md)] border border-border bg-surface px-2.5 text-sm text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
        />
        <Show when={!exactMatchExists()}>
          <Button type="submit" size="xs" variant="secondary" loading={addMutation.isPending()}>
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.add')}</span>
          </Button>
        </Show>
      </form>

      <Show when={suggestions().length > 0}>
        <div class="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pt-1">
          <For each={suggestions()}>
            {tag => (
              <button
                type="button"
                disabled={addMutation.isPending()}
                onClick={() => void addMutation.mutateAsync({ tagId: tag.id, tagName: tag.name, attachedBy: 'human' })}
                class="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-text-muted hover:border-accent hover:text-text transition-colors"
              >
                <Plus class="h-3 w-3" aria-hidden="true" />
                <span>{tag.name}</span>
                <Show when={tag.numBookmarks !== undefined}>
                  <Badge variant="secondary" class="ms-0.5 px-1.5 py-0 text-[10px]">
                    {tag.numBookmarks}
                  </Badge>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export function BookmarkTagsModal(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  bookmarkId: string
  tags: BookmarkTagItem[]
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('actions.edit_tags')}</DialogTitle>
        </DialogHeader>
        <div class="mt-4">
          <BookmarkTagsEditor bookmarkId={props.bookmarkId} tags={props.tags} />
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
