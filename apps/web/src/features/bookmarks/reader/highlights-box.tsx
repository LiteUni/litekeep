import type { ZHighlight, ZHighlightColor } from '@liteuni/litekeep-shared/schemas/highlights'
import type { JSX } from '@solidjs/web'
import { SUPPORTED_HIGHLIGHT_COLORS } from '@liteuni/litekeep-shared/constants'
import { Check, Pencil, Trash2 } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { highlightsApi } from '@/api'
import { Button, IconButton, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { showApiErrorToast } from '../shared/normalize'

export const highlightColors = SUPPORTED_HIGHLIGHT_COLORS

export const highlightBorderClasses: Record<ZHighlightColor, string> = {
  yellow: 'border-s-amber-400',
  red: 'border-s-rose-400',
  green: 'border-s-emerald-400',
  blue: 'border-s-sky-400',
}

export const highlightSwatchClasses: Record<ZHighlightColor, string> = {
  yellow: 'bg-amber-300',
  red: 'bg-rose-300',
  green: 'bg-emerald-300',
  blue: 'bg-sky-300',
}

export async function deleteHighlightWithUndo(
  snapshot: ZHighlight,
  labels: {
    deletedToast: string
    restoredToast: string
    undoLabel: string
    errorFallback: string
  },
  onChanged?: () => void,
): Promise<void> {
  async function restore(): Promise<void> {
    try {
      await highlightsApi.create({
        bookmarkId: snapshot.bookmarkId,
        startOffset: snapshot.startOffset,
        endOffset: snapshot.endOffset,
        color: snapshot.color,
        text: snapshot.text ?? '',
        note: snapshot.note,
      })
      toast.success(labels.restoredToast)
      onChanged?.()
    } catch (err) {
      showApiErrorToast(err, labels.errorFallback)
    }
  }

  try {
    await highlightsApi.remove(snapshot.id)
    onChanged?.()
    toast.success(labels.deletedToast, {
      action: {
        label: labels.undoLabel,
        onClick: async () => restore(),
      },
    })
  } catch (err) {
    showApiErrorToast(err, labels.errorFallback)
  }
}

export function HighlightColorButtons(props: {
  selected: ZHighlightColor
  onSelect: (color: ZHighlightColor) => void
  class?: string
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div class={cn('flex items-center gap-1', props.class)}>
      <For each={highlightColors}>
        {colorOption => (
          <button
            type="button"
            aria-label={t(`highlights.color_names.${colorOption}`)}
            aria-pressed={props.selected === colorOption ? 'true' : 'false'}
            onClick={() => props.onSelect(colorOption)}
            class={cn(
              'h-4 w-4 rounded-full border transition-transform',
              highlightSwatchClasses[colorOption],
              props.selected === colorOption
                ? 'scale-110 border-text ring-1 ring-text/30'
                : 'border-border opacity-70 hover:opacity-100',
            )}
          />
        )}
      </For>
    </div>
  )
}

export interface HighlightsBoxProps {
  bookmarkId: string
  highlights: ZHighlight[]
  activeHighlightId?: string | null
  onSelectHighlight?: (highlight: ZHighlight) => void
  onChanged?: () => void
}

export function HighlightsBox(props: HighlightsBoxProps): JSX.Element {
  const { t } = useTranslation()
  const [editingId, setEditingId] = createSignal<string | null>(null)
  const [noteDraft, setNoteDraft] = createSignal('')
  const [saving, setSaving] = createSignal(false)

  function startEdit(highlight: ZHighlight): void {
    setEditingId(highlight.id)
    setNoteDraft(highlight.note ?? '')
  }

  async function saveNote(highlightId: string): Promise<void> {
    setSaving(true)
    try {
      await highlightsApi.update(highlightId, { note: noteDraft().trim() || null })
      toast.success(t('toasts.highlights.updated'))
      setEditingId(null)
      props.onChanged?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function updateColor(highlightId: string, color: ZHighlightColor): Promise<void> {
    try {
      await highlightsApi.update(highlightId, { color })
      toast.success(t('toasts.highlights.updated'))
      props.onChanged?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function deleteHighlight(highlight: ZHighlight): Promise<void> {
    await deleteHighlightWithUndo(
      highlight,
      {
        deletedToast: t('toasts.highlights.deleted'),
        restoredToast: t('toasts.highlights.restored'),
        undoLabel: t('actions.undo'),
        errorFallback: t('common.something_went_wrong'),
      },
      props.onChanged,
    )
  }

  return (
    <div class="space-y-3">
      <Show
        when={props.highlights.length > 0}
        fallback={<p class="text-xs text-text-muted">{t('highlights.no_highlights')}</p>}
      >
        <div class="space-y-2.5">
          <For each={props.highlights} keyed={item => item.id}>
            {item => (
              <div
                onClick={() => props.onSelectHighlight?.(item())}
                class={cn(
                  'cursor-pointer rounded-[var(--radius-md)] border border-border border-s-4 bg-surface p-3 text-sm transition-colors hover:bg-surface-hover/50',
                  highlightBorderClasses[item().color],
                  props.activeHighlightId === item().id ? 'ring-2 ring-accent' : undefined,
                )}
              >
                <blockquote class="text-xs leading-relaxed text-text">“{item().text}”</blockquote>

                <Show
                  when={editingId() === item().id}
                  fallback={
                    <Show when={item().note}>
                      {note => (
                        <p class="mt-2 rounded-[var(--radius-sm)] bg-surface-muted px-2.5 py-1.5 text-xs text-text-muted">
                          {note()}
                        </p>
                      )}
                    </Show>
                  }
                >
                  <div class="mt-2 space-y-2" onClick={event => event.stopPropagation()}>
                    <textarea
                      rows={2}
                      value={noteDraft()}
                      onInput={event => setNoteDraft(event.currentTarget.value)}
                      placeholder={t('preview.note_placeholder')}
                      class="lk-field-input w-full rounded-[var(--radius-sm)] border border-border bg-surface px-2.5 py-1.5 text-xs text-text focus:border-accent focus:outline-none"
                    />
                    <div class="flex justify-end gap-1.5">
                      <Button size="xs" variant="ghost" onClick={() => setEditingId(null)}>
                        {t('actions.cancel')}
                      </Button>
                      <Button size="xs" loading={saving()} onClick={() => void saveNote(item().id)}>
                        <Check class="h-3 w-3" aria-hidden="true" />
                        <span>{t('actions.save')}</span>
                      </Button>
                    </div>
                  </div>
                </Show>

                <div class="mt-2.5 flex items-center justify-between gap-2" onClick={event => event.stopPropagation()}>
                  <HighlightColorButtons
                    selected={item().color}
                    onSelect={colorOption => void updateColor(item().id, colorOption)}
                  />
                  <div class="flex items-center gap-1">
                    <IconButton
                      size="xs"
                      variant="ghost"
                      label={t('actions.edit_note')}
                      onClick={() => startEdit(item())}
                    >
                      <Pencil class="h-3 w-3" aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      label={t('highlights.delete')}
                      onClick={() => void deleteHighlight(item())}
                    >
                      <Trash2 class="h-3 w-3 text-danger" aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
