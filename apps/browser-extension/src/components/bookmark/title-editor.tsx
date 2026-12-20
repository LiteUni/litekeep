import { Check, Pencil, X } from '@lucide/solid'
import { Show, createEffect, createSignal, untrack } from 'solid-js'
import { Button } from '../ui/button'
import { Input } from '../ui/input'

export interface TitleEditorProps {
  title: string
  onSave: (title: string | null) => Promise<void>
}

/**
 * Inline editable title field for a saved bookmark
 */
export function TitleEditor(props: TitleEditorProps) {
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal(untrack(() => props.title))
  const [saving, setSaving] = createSignal(false)

  createEffect(
    () => props.title,
    nextTitle => {
      if (!untrack(editing)) {
        setDraft(nextTitle)
      }
    },
  )

  const handleCommit = async () => {
    const trimmed = draft().trim()
    setSaving(true)
    try {
      await props.onSave(trimmed === '' ? null : trimmed)
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Show
      when={editing()}
      fallback={
        <div class="group flex items-start justify-between gap-2">
          <h2 class="min-w-0 flex-1 text-sm font-semibold leading-snug text-[var(--fg)] break-words">
            {props.title !== '' ? props.title : 'Untitled'}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Edit title"
            title="Edit title"
            class="size-7 shrink-0 text-[var(--fg-muted)]"
            onClick={() => {
              setDraft(props.title)
              setEditing(true)
            }}
          >
            <Pencil class="size-3.5" />
          </Button>
        </div>
      }
    >
      <form
        class="flex items-center gap-1.5"
        onSubmit={e => {
          e.preventDefault()
          void handleCommit()
        }}
      >
        <Input
          aria-label="Bookmark title"
          value={draft()}
          onInput={e => setDraft(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              setEditing(false)
              setDraft(props.title)
            }
          }}
          autofocus
          class="h-8 text-xs"
        />
        <Button type="submit" size="icon" loading={saving()} aria-label="Save title" class="size-8 shrink-0">
          <Check class="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Cancel title edit"
          class="size-8 shrink-0"
          disabled={saving()}
          onClick={() => {
            setEditing(false)
            setDraft(props.title)
          }}
        >
          <X class="size-3.5" />
        </Button>
      </form>
    </Show>
  )
}
