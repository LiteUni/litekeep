import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import { X } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { Badge } from '../ui/badge'
import { Spinner } from '../ui/spinner'

export interface BookmarkListsProps {
  lists: ZBookmarkList[]
  onRemoveFromList: (listId: string) => Promise<void>
}

/**
 * Renders lists currently containing the active bookmark
 */
export function BookmarkLists(props: BookmarkListsProps) {
  const [removingId, setRemovingId] = createSignal<string | null>(null)

  const handleRemove = async (listId: string) => {
    setRemovingId(listId)
    try {
      await props.onRemoveFromList(listId)
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <Show when={props.lists.length === 0}>
        <span class="text-xs text-[var(--fg-subtle)]">Not in any list</span>
      </Show>
      <For each={props.lists}>
        {list => (
          <Badge variant="secondary" class="gap-1 pr-1">
            <span aria-hidden="true">{list.icon}</span>
            <span class="max-w-[160px] truncate">{list.name}</span>
            <button
              type="button"
              aria-label={`Remove from list ${list.name}`}
              disabled={removingId() === list.id}
              onClick={() => void handleRemove(list.id)}
              class="inline-flex size-4 items-center justify-center rounded-full text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)] disabled:opacity-50"
            >
              <Show when={removingId() === list.id} fallback={<X class="size-3" />}>
                <Spinner class="size-2.5" />
              </Show>
            </button>
          </Badge>
        )}
      </For>
    </div>
  )
}
