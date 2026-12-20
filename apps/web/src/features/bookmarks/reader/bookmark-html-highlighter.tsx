import type { ZHighlight, ZHighlightColor } from '@liteuni/litekeep-shared/schemas/highlights'
import type { JSX } from '@solidjs/web'
import { resolveHighlightRange } from '@liteuni/litekeep-shared/utils/highlight-anchoring'
import { createEffect, createSignal, For, onSettled, Show } from 'solid-js'
import { highlightsApi } from '@/api'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { renderSanitizedHtml } from '../shared/html-sanitizer'
import { showApiErrorToast } from '../shared/normalize'
import { highlightColors, highlightSwatchClasses } from './highlights-box'

const highlightMarkClasses: Record<ZHighlightColor, string> = {
  yellow: 'bg-amber-200/80 dark:bg-amber-500/35 text-inherit rounded-[2px] px-0.5',
  red: 'bg-rose-200/80 dark:bg-rose-500/35 text-inherit rounded-[2px] px-0.5',
  green: 'bg-emerald-200/80 dark:bg-emerald-500/35 text-inherit rounded-[2px] px-0.5',
  blue: 'bg-sky-200/80 dark:bg-sky-500/35 text-inherit rounded-[2px] px-0.5',
}

interface TextSegment {
  node: Text
  start: number
  end: number
}

interface ResolvedSpan {
  id: string
  color: ZHighlightColor
  start: number
  end: number
}

interface PendingSelection {
  text: string
  startOffset: number
  endOffset: number
  left: number
  top: number
}

function collectTextSegments(root: HTMLElement): { segments: TextSegment[]; fullText: string } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const segments: TextSegment[] = []
  let offset = 0
  let current = walker.nextNode()
  while (current !== null) {
    const textNode = current as Text
    const len = textNode.nodeValue?.length ?? 0
    if (len > 0) {
      segments.push({ node: textNode, start: offset, end: offset + len })
      offset += len
    }
    current = walker.nextNode()
  }
  const fullText = segments.map(seg => seg.node.nodeValue ?? '').join('')
  return { segments, fullText }
}

function findBoundaryOffset(segments: TextSegment[], range: Range, edge: 'start' | 'end'): number | null {
  const container = edge === 'start' ? range.startContainer : range.endContainer
  const localOffset = edge === 'start' ? range.startOffset : range.endOffset

  for (const seg of segments) {
    if (seg.node === container) {
      return seg.start + localOffset
    }
  }
  if (container.nodeType !== Node.ELEMENT_NODE) {
    return null
  }
  const ordered = edge === 'start' ? segments : [...segments].reverse()
  const matched = ordered.find(seg => range.intersectsNode(seg.node))
  return matched ? (edge === 'start' ? matched.start : matched.end) : null
}

function computeRangeOffsets(segments: TextSegment[], range: Range): { startOffset: number; endOffset: number } | null {
  const startOffset = findBoundaryOffset(segments, range, 'start')
  const endOffset = findBoundaryOffset(segments, range, 'end')
  if (startOffset === null || endOffset === null || endOffset <= startOffset) {
    return null
  }
  return { startOffset, endOffset }
}

function buildNormalizedSpans(fullText: string, highlights: ZHighlight[]): ResolvedSpan[] {
  const resolved: ResolvedSpan[] = []
  for (const item of highlights) {
    const match = resolveHighlightRange(fullText, {
      startOffset: item.startOffset,
      endOffset: item.endOffset,
      text: item.text ?? '',
    })
    if (match) {
      resolved.push({
        id: item.id,
        color: item.color,
        start: match.startOffset,
        end: match.endOffset,
      })
    }
  }
  resolved.sort((a, b) => a.start - b.start)

  const normalized: ResolvedSpan[] = []
  let maxEnd = 0
  for (const span of resolved) {
    const start = Math.max(span.start, maxEnd)
    if (start < span.end) {
      normalized.push({ ...span, start })
      maxEnd = span.end
    }
  }
  return normalized
}

function wrapSegmentWithMarks(
  seg: TextSegment,
  spans: ResolvedSpan[],
  activeHighlightId: string | null | undefined,
): void {
  const text = seg.node.nodeValue ?? ''
  const parent = seg.node.parentNode
  if (!parent) {
    return
  }
  const frag = document.createDocumentFragment()
  let cursor = seg.start
  for (const span of spans) {
    if (span.start > cursor) {
      frag.appendChild(document.createTextNode(text.slice(cursor - seg.start, span.start - seg.start)))
    }
    const mark = document.createElement('mark')
    mark.dataset.highlightId = span.id
    mark.className = cn(
      'cursor-pointer transition-shadow',
      highlightMarkClasses[span.color],
      activeHighlightId === span.id ? 'ring-2 ring-accent' : undefined,
    )
    mark.textContent = text.slice(Math.max(span.start, seg.start) - seg.start, Math.min(span.end, seg.end) - seg.start)
    frag.appendChild(mark)
    cursor = Math.min(span.end, seg.end)
  }
  if (cursor < seg.end) {
    frag.appendChild(document.createTextNode(text.slice(cursor - seg.start)))
  }
  parent.replaceChild(frag, seg.node)
}

function applyHighlightMarks(
  root: HTMLElement,
  highlights: ZHighlight[],
  activeHighlightId: string | null | undefined,
): void {
  if (highlights.length === 0) {
    return
  }
  const { segments, fullText } = collectTextSegments(root)
  if (segments.length === 0) {
    return
  }
  const spans = buildNormalizedSpans(fullText, highlights)
  if (spans.length === 0) {
    return
  }
  for (const seg of segments) {
    const overlapping = spans.filter(span => span.end > seg.start && span.start < seg.end)
    if (overlapping.length > 0) {
      wrapSegmentWithMarks(seg, overlapping, activeHighlightId)
    }
  }
}

export interface BookmarkHtmlHighlighterProps {
  bookmarkId: string
  html: string
  highlights: ZHighlight[]
  activeHighlightId?: string | null
  style?: JSX.CSSProperties
  class?: string
  onRef?: (el: HTMLElement | undefined) => void
  onHighlightClick?: (highlightId: string) => void
  onHighlightCreated?: (highlight: ZHighlight) => void
}

export function BookmarkHtmlHighlighter(props: BookmarkHtmlHighlighterProps): JSX.Element {
  const { t } = useTranslation()
  const [selection, setSelection] = createSignal<PendingSelection | null>(null)
  const [noteInput, setNoteInput] = createSignal('')
  const [saving, setSaving] = createSignal(false)
  let containerRef: HTMLDivElement | undefined
  let toolbarRef: HTMLDivElement | undefined

  createEffect(
    () => ({
      html: props.html,
      highlights: props.highlights,
      activeId: props.activeHighlightId,
    }),
    ({ html, highlights, activeId }) => {
      if (!containerRef) {
        return
      }
      renderSanitizedHtml(containerRef, html)
      applyHighlightMarks(containerRef, highlights, activeId)
      if (activeId !== undefined && activeId !== null) {
        for (const mark of containerRef.querySelectorAll<HTMLElement>('mark[data-highlight-id]')) {
          if (mark.dataset.highlightId === activeId && typeof mark.scrollIntoView === 'function') {
            mark.scrollIntoView({ behavior: 'smooth', block: 'center' })
            break
          }
        }
      }
    },
  )

  function inspectSelection(): void {
    if (!containerRef) {
      return
    }
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return
    }
    const range = sel.getRangeAt(0)
    if (!containerRef.contains(range.commonAncestorContainer)) {
      return
    }
    const text = sel.toString().trim()
    if (text.length === 0) {
      return
    }
    const { segments } = collectTextSegments(containerRef)
    const offsets = computeRangeOffsets(segments, range)
    if (!offsets) {
      return
    }
    const rect = range.getBoundingClientRect()
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - 120, window.innerWidth - 260))
    const top = Math.max(12, rect.top > 90 ? rect.top - 76 : rect.bottom + 10)
    setSelection({
      text,
      startOffset: offsets.startOffset,
      endOffset: offsets.endOffset,
      left,
      top,
    })
  }

  async function saveHighlight(color: ZHighlightColor): Promise<void> {
    const pending = selection()
    if (!pending || saving()) {
      return
    }
    setSaving(true)
    try {
      const created = await highlightsApi.create({
        bookmarkId: props.bookmarkId,
        startOffset: pending.startOffset,
        endOffset: pending.endOffset,
        color,
        text: pending.text,
        note: noteInput().trim() || null,
      })
      setSelection(null)
      setNoteInput('')
      window.getSelection()?.removeAllRanges()
      props.onHighlightCreated?.(created)
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  onSettled(() => {
    function handleOutsidePointer(event: PointerEvent): void {
      if (!selection()) {
        return
      }
      const target = event.target
      if (!(target instanceof Node)) {
        return
      }
      if (toolbarRef?.contains(target) === true || containerRef?.contains(target) === true) {
        return
      }
      setSelection(null)
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  })

  return (
    <div class="relative">
      <div
        ref={el => {
          containerRef = el
          props.onRef?.(el)
        }}
        data-reader-article="true"
        style={props.style}
        onMouseUp={() => inspectSelection()}
        onKeyUp={() => inspectSelection()}
        onClick={event => {
          const target = event.target
          if (target instanceof HTMLElement) {
            const mark = target.closest<HTMLElement>('mark[data-highlight-id]')
            const highlightId = mark?.dataset.highlightId
            if (highlightId !== undefined) {
              props.onHighlightClick?.(highlightId)
            }
          }
        }}
        class={cn('lk-prose max-w-none', props.class)}
      />

      <Show when={selection()}>
        {pending => (
          <div
            ref={el => {
              toolbarRef = el
            }}
            role="dialog"
            aria-label={t('common.highlights')}
            style={{
              position: 'fixed',
              left: `${Math.round(pending().left)}px`,
              top: `${Math.round(pending().top)}px`,
            }}
            class="z-50 w-60 space-y-2 rounded-[var(--radius-lg)] border border-border bg-surface-elevated p-2.5 shadow-lg"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-medium text-text-muted">{t('highlights.color')}</span>
              <div class="flex items-center gap-1.5">
                <For each={highlightColors}>
                  {colorOption => (
                    <button
                      type="button"
                      disabled={saving()}
                      aria-label={t(`highlights.color_names.${colorOption}`)}
                      onClick={() => void saveHighlight(colorOption)}
                      class={cn(
                        'h-5 w-5 rounded-full border border-border transition-transform hover:scale-110 disabled:opacity-50',
                        highlightSwatchClasses[colorOption],
                      )}
                    />
                  )}
                </For>
              </div>
            </div>
            <input
              type="text"
              value={noteInput()}
              onInput={event => setNoteInput(event.currentTarget.value)}
              placeholder={t('preview.note_placeholder')}
              aria-label={t('common.note')}
              class="lk-field-input h-7 w-full rounded-[var(--radius-sm)] border border-border bg-surface px-2 text-xs text-text focus:border-accent focus:outline-none"
            />
          </div>
        )}
      </Show>
    </div>
  )
}
