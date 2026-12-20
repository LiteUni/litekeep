import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { X } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { Badge } from '../ui/badge'
import { Spinner } from '../ui/spinner'

export interface TagListProps {
  tags: ZBookmark['tags']
  isTagging: boolean
  onRemoveTag: (tagId: string) => Promise<void>
}

/**
 * Displays attached bookmark tags with per-tag removal and active AI-tagging indicator
 */
export function TagList(props: TagListProps) {
  const [removingId, setRemovingId] = createSignal<string | null>(null)

  const handleRemove = async (tagId: string) => {
    setRemovingId(tagId)
    try {
      await props.onRemoveTag(tagId)
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <Show when={props.tags.length === 0 && !props.isTagging}>
        <span class="text-xs text-[var(--fg-subtle)]">No tags attached</span>
      </Show>
      <For each={props.tags}>
        {tag => (
          <Badge variant={tag.attachedBy === 'ai' ? 'outline' : 'secondary'} class="gap-1 pr-1">
            <span>{tag.name}</span>
            <button
              type="button"
              aria-label={`Remove tag ${tag.name}`}
              disabled={removingId() === tag.id}
              onClick={() => void handleRemove(tag.id)}
              class="inline-flex size-4 items-center justify-center rounded-full text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)] disabled:opacity-50"
            >
              <Show when={removingId() === tag.id} fallback={<X class="size-3" />}>
                <Spinner class="size-2.5" />
              </Show>
            </button>
          </Badge>
        )}
      </For>
      <Show when={props.isTagging}>
        <span class="inline-flex items-center gap-1 text-[11px] text-[var(--fg-subtle)]">
          <Spinner class="size-3" />
          Tagging...
        </span>
      </Show>
    </div>
  )
}
