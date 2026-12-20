import type { BookmarkImageFit, BookmarkLayoutMode } from '@/session'
import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { Archive, BookOpen, ExternalLink, FileText, Globe, Image as ImageIcon, LoaderCircle, Star } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Badge, Checkbox, MarkdownView } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { A, useNavigate } from '@/router'
import {
  isBookmarkSelected,
  isBulkSelectionMode,
  localSettings,
  toggleBookmarkSelection,
  useUserSettings,
} from '@/session'
import {
  getBookmarkHostname,
  getBookmarkPreviewImageSrc,
  getBookmarkTitle,
  getBookmarkUrl,
  isBookmarkCrawling,
} from '../shared/normalize'
import { BookmarkActionBar } from './bookmark-actions'
import { TagList } from './tag-list'

export interface BookmarkCardProps {
  bookmark: ZBookmark
  layout?: BookmarkLayoutMode
  focused?: boolean
  onFocus?: () => void
  onDeleted?: () => void
  onUpdated?: (updated: ZBookmark) => void
}

function getTypeFallbackIcon(bookmark: ZBookmark): JSX.Element {
  if (bookmark.content.type === 'text') {
    return <FileText class="h-6 w-6 text-text-subtle" aria-hidden="true" />
  }
  if (bookmark.content.type === 'asset') {
    if (bookmark.content.assetType === 'pdf') {
      return <FileText class="h-6 w-6 text-accent" aria-hidden="true" />
    }
    return <ImageIcon class="h-6 w-6 text-text-subtle" aria-hidden="true" />
  }
  return <Globe class="h-6 w-6 text-text-subtle" aria-hidden="true" />
}

function BookmarkMediaPreview(props: {
  bookmark: ZBookmark
  imageFit: BookmarkImageFit
  compact?: boolean
  listMode?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const preview = createMemo(() => getBookmarkPreviewImageSrc(props.bookmark))
  const isCrawling = () => isBookmarkCrawling(props.bookmark)

  const sizeClass = () => {
    if (props.compact === true) {
      return 'h-10 w-10 shrink-0 rounded-[var(--radius-sm)]'
    }
    if (props.listMode === true) {
      return 'h-28 w-full sm:h-24 sm:w-36 shrink-0 rounded-[var(--radius-md)]'
    }
    return 'aspect-[16/10] w-full'
  }

  return (
    <Show
      when={preview()}
      fallback={
        <Show when={props.bookmark.content.type !== 'text' || props.compact === true}>
          <div class={cn('relative flex items-center justify-center overflow-hidden bg-surface-muted', sizeClass())}>
            <Show
              when={isCrawling()}
              fallback={
                <div class="flex flex-col items-center gap-1 px-2 text-center">
                  {getTypeFallbackIcon(props.bookmark)}
                  <Show
                    when={
                      props.compact !== true &&
                      props.bookmark.content.type === 'asset' &&
                      props.bookmark.content.assetType === 'pdf'
                    }
                  >
                    <span class="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                      {t('common.pdf')}
                    </span>
                  </Show>
                </div>
              }
            >
              <LoaderCircle class="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
            </Show>
          </div>
        </Show>
      }
    >
      {img => (
        <div class={cn('relative overflow-hidden bg-surface-muted', sizeClass())}>
          <img
            src={img().src}
            alt={getBookmarkTitle(props.bookmark, t('common.untitled'))}
            loading="lazy"
            class={cn(
              'h-full w-full transition-transform duration-300 group-hover:scale-[1.02]',
              props.imageFit === 'contain' ? 'object-contain p-1' : 'object-cover',
            )}
          />
          <Show when={isCrawling()}>
            <span class="absolute end-2 top-2 rounded-full bg-surface/90 p-1 shadow-xs">
              <LoaderCircle class="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
            </span>
          </Show>
        </div>
      )}
    </Show>
  )
}

function BookmarkFooterLinks(props: {
  bookmark: ZBookmark
  compact: boolean
  originalUrl: string | null
  onDeleted?: () => void
  onUpdated?: (updated: ZBookmark) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div class="flex shrink-0 items-center gap-0.5">
      <Show when={!props.compact}>
        <A
          href={`/reader/${props.bookmark.id}`}
          onClick={event => event.stopPropagation()}
          title={t('preview.reader_view')}
          aria-label={t('preview.reader_view')}
          class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
        >
          <BookOpen class="h-3.5 w-3.5" aria-hidden="true" />
        </A>
        <Show when={props.originalUrl}>
          {url => (
            <a
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={event => event.stopPropagation()}
              title={t('actions.open_original')}
              aria-label={t('actions.open_original')}
              class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors hover:bg-surface-hover hover:text-text"
            >
              <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </Show>
      </Show>
      <BookmarkActionBar bookmark={props.bookmark} compact onDeleted={props.onDeleted} onUpdated={props.onUpdated} />
    </div>
  )
}

function BookmarkStatusIcons(props: { favourited: boolean; archived: boolean }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div class="flex shrink-0 items-center gap-1 pt-0.5">
      <Show when={props.favourited}>
        <Star class="h-3.5 w-3.5 fill-warning text-warning" aria-label={t('lists.favourites')} />
      </Show>
      <Show when={props.archived}>
        <Archive class="h-3.5 w-3.5 text-text-subtle" aria-label={t('preview.archived_status')} />
      </Show>
    </div>
  )
}

function BookmarkCardMetaRow(props: {
  bookmark: ZBookmark
  favicon: string | null
  hostname: string | null
  compact: boolean
}): JSX.Element {
  const isPdf = () => props.bookmark.content.type === 'asset' && props.bookmark.content.assetType === 'pdf'
  return (
    <div class="flex min-w-0 items-center gap-1.5 truncate">
      <Show when={props.favicon}>
        {iconUrl => (
          <img src={iconUrl()} alt="" loading="lazy" class="h-3.5 w-3.5 shrink-0 rounded-[2px] object-contain" />
        )}
      </Show>
      <Show when={props.hostname}>{host => <span class="truncate">{host()}</span>}</Show>
      <Show when={props.hostname !== null && !props.compact}>
        <span aria-hidden="true">·</span>
      </Show>
      <Show when={!props.compact}>
        <time class="shrink-0 tabular-nums">{formatShortDate(props.bookmark.createdAt)}</time>
      </Show>
      <Show when={isPdf()}>
        <Badge variant="outline" class="px-1.5 py-0 text-[10px]">
          PDF
        </Badge>
      </Show>
    </div>
  )
}

function getSecondarySnippet(bookmark: ZBookmark): string | null {
  const note = bookmark.note?.trim()
  if (note !== undefined && note.length > 0) {
    return note
  }
  if (bookmark.content.type === 'link') {
    return bookmark.content.description ?? bookmark.summary ?? null
  }
  return bookmark.summary ?? null
}

function BookmarkCardVisual(props: {
  bookmark: ZBookmark
  imageFit: BookmarkImageFit
  compact: boolean
  listMode: boolean
}): JSX.Element {
  return (
    <Show
      when={props.bookmark.content.type === 'text' && !props.compact}
      fallback={
        <div class={cn(props.listMode ? 'sm:p-3 sm:pe-0' : undefined)}>
          <BookmarkMediaPreview
            bookmark={props.bookmark}
            imageFit={props.imageFit}
            compact={props.compact}
            listMode={props.listMode}
          />
        </div>
      }
    >
      <div
        class={cn(
          'overflow-hidden border-b border-border/60 bg-surface-muted/45 px-4 pt-4 pb-3 text-sm text-text',
          props.listMode ? 'sm:w-56 sm:shrink-0 sm:border-e sm:border-b-0' : 'max-h-44',
        )}
      >
        <MarkdownView
          content={props.bookmark.content.type === 'text' ? props.bookmark.content.text : ''}
          class="line-clamp-5 text-xs leading-relaxed"
        />
      </div>
    </Show>
  )
}

export function BookmarkCard(props: BookmarkCardProps): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { settings } = useUserSettings()

  const local = () => localSettings()
  const layout = () => props.layout ?? local().gridLayout
  const selected = () => isBookmarkSelected(props.bookmark.id)
  const bulkActive = () => isBulkSelectionMode()
  const title = () => getBookmarkTitle(props.bookmark, t('common.untitled'))
  const hostname = () => getBookmarkHostname(props.bookmark)
  const originalUrl = () => getBookmarkUrl(props.bookmark)
  const favicon = () => (props.bookmark.content.type === 'link' ? (props.bookmark.content.favicon ?? null) : null)
  const secondarySnippet = () => getSecondarySnippet(props.bookmark)

  function openCard(event: MouseEvent): void {
    props.onFocus?.()
    if (bulkActive() || event.shiftKey || event.metaKey || event.ctrlKey) {
      event.preventDefault()
      toggleBookmarkSelection(props.bookmark.id)
      return
    }
    const url = originalUrl()
    if (settings().bookmarkClickAction === 'open_original_link' && url !== null) {
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    navigate(`/dashboard/bookmarks/${props.bookmark.id}`)
  }

  function handleDragStart(event: DragEvent): void {
    if (!event.dataTransfer) {
      return
    }
    event.dataTransfer.setData('text/bookmark-id', props.bookmark.id)
    event.dataTransfer.effectAllowed = 'copyMove'
  }

  const isCompact = () => layout() === 'compact'
  const isList = () => layout() === 'list'

  return (
    <article
      data-bookmark-card={props.bookmark.id}
      data-focused={props.focused === true ? 'true' : undefined}
      draggable={!bulkActive() ? 'true' : 'false'}
      onDragStart={handleDragStart}
      onClick={openCard}
      class={cn(
        'group relative flex cursor-pointer overflow-hidden rounded-[var(--radius-xl)] border bg-surface text-text shadow-2xs transition-[border-color,box-shadow,background-color] duration-[var(--t-snap)] hover:border-border-strong hover:shadow-sm',
        selected() ? 'border-accent ring-2 ring-accent/25 bg-accent-soft/25' : 'border-border',
        props.focused === true ? 'ring-2 ring-accent' : undefined,
        isCompact()
          ? 'flex-row items-center gap-3 px-3 py-2 rounded-[var(--radius-lg)]'
          : isList()
            ? 'flex-col sm:flex-row sm:items-stretch'
            : 'flex-col',
      )}
    >
      <div
        onClick={event => event.stopPropagation()}
        class={cn(
          'z-10 flex items-center',
          isCompact()
            ? 'shrink-0'
            : cn(
                'absolute start-2.5 top-2.5 rounded-[var(--radius-sm)] bg-surface/90 p-1 shadow-xs backdrop-blur-xs transition-opacity',
                bulkActive() || selected()
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
              ),
        )}
      >
        <Checkbox
          checked={selected()}
          onChange={() => toggleBookmarkSelection(props.bookmark.id)}
          aria-label={t('actions.select')}
        />
      </div>

      <BookmarkCardVisual
        bookmark={props.bookmark}
        imageFit={local().imageFit}
        compact={isCompact()}
        listMode={isList()}
      />

      <div class={cn('flex min-w-0 flex-1 flex-col justify-between gap-2', isCompact() ? 'py-0.5' : 'p-3.5')}>
        <div class="min-w-0 space-y-1.5">
          <Show when={local().showTitle}>
            <div class="flex items-start justify-between gap-2">
              <h3
                class={cn(
                  'font-semibold leading-snug text-text',
                  isCompact() ? 'truncate text-sm' : 'line-clamp-2 text-[15px]',
                )}
              >
                {title()}
              </h3>
              <Show when={!isCompact()}>
                <BookmarkStatusIcons favourited={props.bookmark.favourited} archived={props.bookmark.archived} />
              </Show>
            </div>
          </Show>

          <Show when={!isCompact() && local().showNotes && secondarySnippet()}>
            {snippet => <p class="line-clamp-2 text-xs leading-relaxed text-text-muted">{snippet()}</p>}
          </Show>

          <Show when={!isCompact() && local().showTags && props.bookmark.tags.length > 0}>
            <TagList tags={props.bookmark.tags} maxVisible={4} class="pt-0.5" />
          </Show>
        </div>

        <div
          class={cn(
            'flex items-center justify-between gap-2 pt-1 text-xs text-text-subtle',
            isCompact() ? 'pt-0' : 'border-t border-border/50',
          )}
        >
          <BookmarkCardMetaRow
            bookmark={props.bookmark}
            favicon={favicon()}
            hostname={hostname()}
            compact={isCompact()}
          />

          <BookmarkFooterLinks
            bookmark={props.bookmark}
            compact={isCompact()}
            originalUrl={originalUrl()}
            onDeleted={props.onDeleted}
            onUpdated={props.onUpdated}
          />
        </div>
      </div>
    </article>
  )
}
