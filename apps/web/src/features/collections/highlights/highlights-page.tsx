import type { ZHighlightColor, ZHighlightWithBookmark } from '@liteuni/litekeep-shared/schemas/highlights'
import type { JSX } from '@solidjs/web'
import { BookOpen, Check, ExternalLink, Highlighter, Pencil, Trash2 } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { createInfiniteQuery, highlightsApi } from '@/api'
import { Alert, Button, EmptyState, IconButton, PageHeader, Skeleton, toast } from '@/components/ui'
import { getErrorMessage, showApiErrorToast } from '@/features/bookmarks'
import {
  deleteHighlightWithUndo,
  highlightBorderClasses,
  HighlightColorButtons,
  highlightColors,
  highlightSwatchClasses,
} from '@/features/bookmarks/reader/highlights-box'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { A } from '@/router'

function HighlightFeedCard(props: { highlight: ZHighlightWithBookmark; onChanged: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [editing, setEditing] = createSignal(false)
  const [noteDraft, setNoteDraft] = createSignal(untrack(() => props.highlight.note ?? ''))
  const [saving, setSaving] = createSignal(false)

  async function saveNote(): Promise<void> {
    setSaving(true)
    try {
      await highlightsApi.update(props.highlight.id, { note: noteDraft().trim() || null })
      toast.success(t('toasts.highlights.updated'))
      setEditing(false)
      props.onChanged()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function changeColor(color: ZHighlightColor): Promise<void> {
    try {
      await highlightsApi.update(props.highlight.id, { color })
      toast.success(t('toasts.highlights.updated'))
      props.onChanged()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function remove(): Promise<void> {
    await deleteHighlightWithUndo(
      props.highlight,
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
    <article
      class={cn(
        'flex flex-col justify-between gap-3 rounded-[var(--radius-xl)] border border-border border-s-4 bg-surface p-4 shadow-2xs',
        highlightBorderClasses[props.highlight.color],
      )}
    >
      <div class="space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <A
              href={`/reader/${props.highlight.bookmarkId}?highlight=${props.highlight.id}`}
              class="line-clamp-1 text-sm font-semibold text-text hover:text-accent hover:underline"
            >
              {props.highlight.bookmark?.title ?? t('common.untitled')}
            </A>
            <Show when={props.highlight.bookmark?.url}>
              {url => (
                <a
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent"
                >
                  <span class="max-w-xs truncate">{url()}</span>
                  <ExternalLink class="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
              )}
            </Show>
          </div>
          <time class="shrink-0 text-xs tabular-nums text-text-subtle">
            {formatShortDate(props.highlight.createdAt)}
          </time>
        </div>

        <blockquote class="text-sm leading-relaxed text-text">“{props.highlight.text}”</blockquote>

        <Show
          when={editing()}
          fallback={
            <Show when={props.highlight.note}>
              {note => (
                <p class="rounded-[var(--radius-md)] bg-surface-muted/60 px-3 py-2 text-xs text-text-muted">{note()}</p>
              )}
            </Show>
          }
        >
          <div class="space-y-2">
            <textarea
              rows={2}
              value={noteDraft()}
              onInput={event => setNoteDraft(event.currentTarget.value)}
              placeholder={t('preview.note_placeholder')}
              class="lk-field-input w-full rounded-[var(--radius-md)] border border-border bg-surface px-2.5 py-1.5 text-xs text-text focus:border-accent focus:outline-none"
            />
            <div class="flex justify-end gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
                {t('actions.cancel')}
              </Button>
              <Button size="xs" loading={saving()} onClick={() => void saveNote()}>
                <Check class="h-3 w-3" aria-hidden="true" />
                <span>{t('actions.save')}</span>
              </Button>
            </div>
          </div>
        </Show>
      </div>

      <div class="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
        <HighlightColorButtons
          selected={props.highlight.color}
          onSelect={colorOption => void changeColor(colorOption)}
          class="gap-1.5"
        />

        <div class="flex items-center gap-1">
          <A
            href={`/reader/${props.highlight.bookmarkId}?highlight=${props.highlight.id}`}
            title={t('preview.reader_view')}
            aria-label={t('preview.reader_view')}
            class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
          >
            <BookOpen class="h-3.5 w-3.5" aria-hidden="true" />
          </A>
          <IconButton
            size="xs"
            variant="ghost"
            label={t('actions.edit_note')}
            onClick={() => {
              setNoteDraft(props.highlight.note ?? '')
              setEditing(true)
            }}
          >
            <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton size="xs" variant="ghost" label={t('highlights.delete')} onClick={() => void remove()}>
            <Trash2 class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </article>
  )
}

export function HighlightsPage(): JSX.Element {
  const { t } = useTranslation()
  const [searchInput, setSearchInput] = createSignal('')
  const [debouncedQuery, setDebouncedQuery] = createSignal('')
  const [colorFilter, setColorFilter] = createSignal<ZHighlightColor | 'all'>('all')
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(searchInput, value => {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
    timer = setTimeout(setDebouncedQuery, 250, value.trim())
  })

  onSettled(() => {
    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  })

  const query = createInfiniteQuery({
    key: () => ['highlights', debouncedQuery(), colorFilter()] as const,
    fetcher: async cursor => {
      const q = debouncedQuery()
      const selected = colorFilter()
      const color = selected === 'all' ? undefined : selected
      if (q.length > 0) {
        return highlightsApi.search({ q, cursor: cursor ?? undefined, limit: 30, color })
      }
      return highlightsApi.list({ cursor: cursor ?? undefined, limit: 30, color })
    },
    getNextCursor: last => last.nextCursor,
  })

  const highlights = createMemo(() => query.pages().flatMap(page => page.highlights))
  const hasFilters = () => debouncedQuery().length > 0 || colorFilter() !== 'all'

  return (
    <div class="space-y-5">
      <PageHeader title={t('shell.highlights')} icon={<Highlighter class="h-4 w-4" aria-hidden="true" />} />

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="search"
          value={searchInput()}
          placeholder={t('highlights.filter_placeholder')}
          aria-label={t('highlights.filter_label')}
          onInput={event => setSearchInput(event.currentTarget.value)}
          class="lk-field-input h-9 w-full max-w-sm rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
        />

        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('highlights.filter_by_color')}>
          <Button
            size="xs"
            variant={colorFilter() === 'all' ? 'primary' : 'outline'}
            onClick={() => setColorFilter('all')}
          >
            {t('lists.builder.any')}
          </Button>
          <For each={highlightColors}>
            {color => (
              <button
                type="button"
                aria-pressed={colorFilter() === color ? 'true' : 'false'}
                onClick={() => setColorFilter(colorFilter() === color ? 'all' : color)}
                class={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-md)] border px-2.5 text-xs font-medium transition-colors',
                  colorFilter() === color
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-border bg-surface text-text-muted hover:bg-surface-hover',
                )}
              >
                <span class={cn('h-3 w-3 rounded-full', highlightSwatchClasses[color])} />
                <span>{t(`highlights.color_names.${color}`)}</span>
              </button>
            )}
          </For>
        </div>
      </div>

      <Show when={getErrorMessage(query.error())}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>

      <Show
        when={!query.isLoading()}
        fallback={
          <div class="grid gap-4 md:grid-cols-2">
            <Skeleton class="h-36 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-36 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={highlights().length > 0}
          fallback={
            <EmptyState
              icon={<Highlighter class="h-5 w-5" aria-hidden="true" />}
              title={hasFilters() ? t('highlights.no_matches') : t('highlights.empty_title')}
              description={hasFilters() ? undefined : t('highlights.empty_description')}
              action={
                hasFilters() ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearchInput('')
                      setColorFilter('all')
                    }}
                  >
                    {t('highlights.clear_filter')}
                  </Button>
                ) : undefined
              }
            />
          }
        >
          <div class="grid gap-4 md:grid-cols-2">
            <For each={highlights()} keyed={item => item.id}>
              {item => <HighlightFeedCard highlight={item()} onChanged={() => void query.refetch()} />}
            </For>
          </div>

          <Show when={query.hasNextPage()}>
            <div class="flex justify-center pt-2">
              <Button variant="outline" loading={query.isFetchingNextPage()} onClick={() => void query.fetchNextPage()}>
                {t('actions.load_more')}
              </Button>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  )
}
