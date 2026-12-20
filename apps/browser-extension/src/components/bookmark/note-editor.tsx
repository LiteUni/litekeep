import { Show, createEffect, createSignal, onCleanup, untrack } from 'solid-js'
import { Textarea } from '../ui/textarea'

export interface NoteEditorProps {
  note: string | null | undefined
  onSave: (note: string) => Promise<void>
}

const debounceDelayMs = 600

/**
 * Debounced note editor persisting changes automatically and on blur
 */
export function NoteEditor(props: NoteEditorProps) {
  const [value, setValue] = createSignal(untrack(() => props.note ?? ''))
  const [dirty, setDirty] = createSignal(false)
  const [saveState, setSaveState] = createSignal<'idle' | 'saving' | 'saved' | 'error'>('idle')
  let timerId: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => props.note ?? '',
    serverNote => {
      if (!untrack(dirty)) {
        setValue(serverNote)
      }
    },
  )

  const flushSave = async (textToSave: string) => {
    if (timerId !== undefined) {
      clearTimeout(timerId)
      timerId = undefined
    }
    setSaveState('saving')
    try {
      await props.onSave(textToSave)
      setDirty(false)
      setSaveState('saved')
    } catch {
      setSaveState('error')
    }
  }

  onCleanup(() => {
    if (timerId !== undefined) {
      clearTimeout(timerId)
    }
  })

  return (
    <div class="space-y-1.5">
      <div class="flex items-center justify-between">
        <label for="bookmark-note" class="text-xs font-medium text-[var(--fg-muted)]">
          Note
        </label>
        <span class="text-[11px] text-[var(--fg-subtle)]" aria-live="polite">
          <Show when={saveState() === 'saving'}>Saving...</Show>
          <Show when={saveState() === 'saved'}>Saved</Show>
          <Show when={saveState() === 'error'}>
            <span class="text-[var(--destructive)]">Save failed</span>
          </Show>
        </span>
      </div>
      <Textarea
        id="bookmark-note"
        placeholder="Add a note about this bookmark..."
        value={value()}
        onInput={e => {
          const next = e.currentTarget.value
          setValue(next)
          setDirty(true)
          setSaveState('idle')
          if (timerId !== undefined) {
            clearTimeout(timerId)
          }
          timerId = setTimeout(() => {
            void flushSave(next)
          }, debounceDelayMs)
        }}
        onBlur={() => {
          if (dirty()) {
            void flushSave(value())
          }
        }}
        class="min-h-[78px] text-xs"
      />
    </div>
  )
}
