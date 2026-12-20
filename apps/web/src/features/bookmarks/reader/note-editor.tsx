import type { JSX } from '@solidjs/web'
import { Check, LoaderCircle } from '@lucide/solid'
import { createEffect, createSignal, onSettled, Show, untrack } from 'solid-js'
import { bookmarksApi } from '@/api'
import { MarkdownEditor } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'

const noteAutosaveDelayMs = 800

export interface NoteEditorProps {
  bookmarkId: string
  initialNote: string
}

export function NoteEditor(props: NoteEditorProps): JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = createSignal(untrack(() => props.initialNote))
  const [status, setStatus] = createSignal<'idle' | 'saving' | 'saved' | 'error'>('idle')
  let lastSaved = untrack(() => props.initialNote)
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => ({ id: props.bookmarkId, note: props.initialNote }),
    ({ note }) => {
      if (note !== lastSaved && status() === 'idle') {
        lastSaved = note
        setDraft(note)
      }
    },
  )

  async function saveNow(value: string): Promise<void> {
    if (value === lastSaved) {
      return
    }
    setStatus('saving')
    try {
      await bookmarksApi.update(props.bookmarkId, { note: value })
      lastSaved = value
      setStatus('saved')
      invalidateBookmarkQueries()
    } catch (err) {
      setStatus('error')
      showApiErrorToast(err, t('preview.note_save_failed'))
    }
  }

  function handleChange(next: string): void {
    setDraft(next)
    if (timer !== undefined) {
      clearTimeout(timer)
    }
    setStatus('saving')
    timer = setTimeout(() => {
      timer = undefined
      void saveNow(next)
    }, noteAutosaveDelayMs)
  }

  onSettled(() => {
    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
  })

  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.note')}</span>
        <span class="inline-flex items-center gap-1 text-xs text-text-subtle">
          <Show when={status() === 'saving'}>
            <LoaderCircle class="h-3 w-3 animate-spin" aria-hidden="true" />
            <span>{t('preview.saving')}</span>
          </Show>
          <Show when={status() === 'saved'}>
            <Check class="h-3 w-3 text-success" aria-hidden="true" />
            <span>{t('preview.saved')}</span>
          </Show>
          <Show when={status() === 'error'}>
            <span class="text-danger">{t('preview.note_save_failed')}</span>
          </Show>
          <Show when={status() === 'idle'}>
            <span>{t('preview.saves_automatically')}</span>
          </Show>
        </span>
      </div>
      <MarkdownEditor value={draft()} onChange={handleChange} minRows={5} placeholder={t('preview.note_placeholder')} />
    </div>
  )
}
