import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZHighlight } from '@liteuni/litekeep-shared/schemas/highlights'
import type { JSX } from '@solidjs/web'
import { READER_FONT_FAMILIES } from '@liteuni/litekeep-shared/constants'
import {
  Archive,
  ArrowLeft,
  CheckCheck,
  ExternalLink,
  Highlighter,
  Paperclip,
  PenLine,
  Sparkles,
  Star,
  X,
} from '@lucide/solid'
import { createMemo, createSignal, Show, untrack } from 'solid-js'
import { bookmarksApi, createQuery } from '@/api'
import {
  Alert,
  Badge,
  Button,
  IconButton,
  MarkdownView,
  Skeleton,
  Spinner,
  TabContent,
  TabList,
  Tabs,
  TabTrigger,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { canGoBackInApp, formatShortDate } from '@/lib/format'
import { useNavigate, useParams, useSearchParams } from '@/router'
import { useUserSettings } from '@/session'
import { BookmarkTagsEditor } from '../components/tag-list'
import { AttachmentBox } from '../reader/attachment-box'
import { BookmarkHtmlHighlighter } from '../reader/bookmark-html-highlighter'
import { BookmarkListsField } from '../reader/bookmark-lists-field'
import { HighlightsBox } from '../reader/highlights-box'
import { NoteEditor } from '../reader/note-editor'
import { ReaderSettingsPopover } from '../reader/reader-settings-popover'
import { ScrollProgressTracker } from '../reader/scroll-progress-tracker'
import { SummarizeBookmarkArea } from '../reader/summarize-area'
import { setBookmarkArchivedWithUndo } from '../shared/bulk-mutations'
import {
  getBookmarkAssetUrl,
  getBookmarkHostname,
  getBookmarkPreviewImageSrc,
  getBookmarkTitle,
  getBookmarkUrl,
  invalidateBookmarkQueries,
  isBookmarkCrawling,
  showApiErrorToast,
} from '../shared/normalize'

type DrawerTab = 'highlights' | 'note' | 'ai' | 'attachments'

function estimateReadingMinutes(text: string): number {
  const plain = text.replace(/<[^>]+>/g, ' ').trim()
  if (plain.length === 0) {
    return 1
  }
  return Math.max(1, Math.round(plain.split(/\s+/).length / 200))
}

function ReaderArticleBody(props: {
  bookmark: ZBookmark
  html: string
  htmlLoading: boolean
  highlights: ZHighlight[]
  activeHighlightId: string | null
  proseStyle: JSX.CSSProperties
  onRef: (el: HTMLElement | undefined) => void
  onSelectHighlight: (id: string) => void
  onHighlightCreated: (created: ZHighlight) => void
}): JSX.Element {
  const { t } = useTranslation()
  const bannerImg = () => getBookmarkPreviewImageSrc(props.bookmark)

  return (
    <Show
      when={props.bookmark.content.type === 'link'}
      fallback={
        <Show
          when={props.bookmark.content.type === 'text'}
          fallback={
            <div ref={el => props.onRef(el)}>
              <Show
                when={props.bookmark.content.type === 'asset' && props.bookmark.content.assetType === 'pdf'}
                fallback={
                  <Show when={bannerImg()}>
                    {img => (
                      <img
                        src={img().src}
                        alt={getBookmarkTitle(props.bookmark, t('common.untitled'))}
                        class="mx-auto max-h-[75vh] rounded-[var(--radius-lg)] object-contain"
                      />
                    )}
                  </Show>
                }
              >
                <iframe
                  src={getBookmarkAssetUrl(
                    props.bookmark.content.type === 'asset' ? props.bookmark.content.assetId : '',
                    false,
                  )}
                  title={getBookmarkTitle(props.bookmark, t('common.untitled'))}
                  class="h-[75vh] w-full rounded-[var(--radius-lg)] border border-border"
                />
              </Show>
            </div>
          }
        >
          <div ref={el => props.onRef(el)} style={props.proseStyle}>
            <MarkdownView
              content={props.bookmark.content.type === 'text' ? props.bookmark.content.text : ''}
              class="max-w-none"
            />
          </div>
        </Show>
      }
    >
      <Show
        when={props.html.length > 0}
        fallback={
          <Show
            when={isBookmarkCrawling(props.bookmark) || props.htmlLoading}
            fallback={
              <Alert variant="warning" title={t('preview.fetch_error_title')}>
                {t('preview.fetch_error_description')}
              </Alert>
            }
          >
            <div class="flex items-center gap-2 py-8 text-sm text-text-muted">
              <Spinner size="sm" />
              <span>{t('preview.crawling_in_progress')}</span>
            </div>
          </Show>
        }
      >
        <BookmarkHtmlHighlighter
          bookmarkId={props.bookmark.id}
          html={props.html}
          highlights={props.highlights}
          activeHighlightId={props.activeHighlightId}
          style={props.proseStyle}
          onRef={props.onRef}
          onHighlightClick={props.onSelectHighlight}
          onHighlightCreated={props.onHighlightCreated}
        />
      </Show>
    </Show>
  )
}

export function ReaderPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = useParams<{ bookmarkId: string }>()
  const [searchParams] = useSearchParams()
  const { readerSettings } = useUserSettings()

  const bookmarkId = () => params.bookmarkId ?? ''
  const [drawerOpen, setDrawerOpen] = createSignal(false)
  const [drawerTab, setDrawerTab] = createSignal<DrawerTab>('highlights')
  const [activeHighlightId, setActiveHighlightId] = createSignal<string | null>(
    untrack(() => (typeof searchParams.highlight === 'string' ? searchParams.highlight : null)),
  )
  const [articleEl, setArticleEl] = createSignal<HTMLElement | undefined>(undefined)

  const bookmarkQuery = createQuery({
    key: () => ['bookmarks', 'reader', bookmarkId()] as const,
    enabled: () => bookmarkId().length > 0,
    fetcher: async () => bookmarksApi.get(bookmarkId(), true),
  })

  const highlightsQuery = createQuery({
    key: () => ['bookmarks', bookmarkId(), 'highlights'] as const,
    enabled: () => bookmarkId().length > 0,
    fetcher: async () => bookmarksApi.highlights(bookmarkId()),
  })

  const fallbackHtmlQuery = createQuery({
    key: () => ['bookmarks', bookmarkId(), 'content', 'html'] as const,
    enabled: () => {
      const bm = bookmarkQuery.data()
      return (
        bm !== undefined &&
        bm.content.type === 'link' &&
        (bm.content.htmlContent === undefined || bm.content.htmlContent === null) &&
        bm.content.contentAssetId !== undefined &&
        bm.content.contentAssetId !== null
      )
    },
    fetcher: async () => bookmarksApi.content(bookmarkId(), { format: 'html' }),
  })

  const bookmark = () => bookmarkQuery.data()
  const htmlContent = createMemo(() => {
    const bm = bookmark()
    if (!bm || bm.content.type !== 'link') {
      return ''
    }
    return bm.content.htmlContent ?? fallbackHtmlQuery.data()?.content ?? ''
  })

  const readingMinutes = createMemo(() => {
    const bm = bookmark()
    if (!bm) {
      return 1
    }
    return estimateReadingMinutes(bm.content.type === 'text' ? bm.content.text : htmlContent())
  })

  const proseStyle = createMemo<JSX.CSSProperties>(() => {
    const active = readerSettings()
    return {
      'font-family': READER_FONT_FAMILIES[active.fontFamily],
      'font-size': `${active.fontSize}px`,
      'line-height': String(active.lineHeight),
    }
  })

  function goBack(): void {
    if (canGoBackInApp()) {
      navigate(-1)
    } else {
      navigate('/dashboard/bookmarks')
    }
  }

  async function toggleFavorite(bm: ZBookmark): Promise<void> {
    try {
      await bookmarksApi.update(bm.id, { favourited: !bm.favourited })
      invalidateBookmarkQueries()
      void bookmarkQuery.refetch()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function finishAndArchive(bm: ZBookmark): Promise<void> {
    await setBookmarkArchivedWithUndo(bm.id, !bm.archived, {
      archivedToast: t('toasts.bookmarks.archived'),
      restoredToast: t('toasts.bookmarks.restored'),
      undoLabel: t('actions.undo'),
      errorFallback: t('common.something_went_wrong'),
    })
    void bookmarkQuery.refetch()
  }

  function openPanel(tab: DrawerTab): void {
    if (drawerOpen() && drawerTab() === tab) {
      setDrawerOpen(false)
    } else {
      setDrawerTab(tab)
      setDrawerOpen(true)
    }
  }

  return (
    <div class="space-y-4">
      <Show
        when={!bookmarkQuery.isLoading()}
        fallback={
          <div class="mx-auto max-w-3xl space-y-4">
            <Skeleton class="h-12 w-full rounded-[var(--radius-lg)]" />
            <Skeleton class="h-80 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={bookmark()}
          fallback={
            <Alert variant="danger" title={t('preview.load_failed_title')}>
              <div class="flex items-center justify-between gap-2">
                <span>{t('preview.load_failed_description')}</span>
                <Button size="xs" variant="outline" onClick={() => void bookmarkQuery.refetch()}>
                  {t('actions.retry')}
                </Button>
              </div>
            </Alert>
          }
        >
          {bm => {
            const url = () => getBookmarkUrl(bm())
            const host = () => getBookmarkHostname(bm())
            const bannerImg = () => getBookmarkPreviewImageSrc(bm())
            const highlights = () => highlightsQuery.data()?.highlights ?? []
            const authorName = () =>
              bm().content.type === 'link' ? ((bm().content as { author?: string | null }).author ?? null) : null
            const publishedDate = () =>
              bm().content.type === 'link'
                ? ((bm().content as { datePublished?: Date | string | null }).datePublished ?? null)
                : null

            return (
              <>
                <header class="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xl)] border border-border bg-surface/95 px-3 py-2 shadow-xs backdrop-blur-sm">
                  <div class="flex min-w-0 items-center gap-2">
                    <Button size="xs" variant="ghost" onClick={goBack}>
                      <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('actions.go_back')}</span>
                    </Button>
                    <Badge variant="secondary" class="hidden sm:inline-flex">
                      {t('preview.reading_time', { minutes: readingMinutes() })}
                    </Badge>
                    <Show when={url()}>
                      {external => (
                        <a
                          href={external()}
                          target="_blank"
                          rel="noopener noreferrer"
                          class="hidden items-center gap-1 text-xs text-text-muted hover:text-accent md:inline-flex"
                        >
                          <span class="max-w-44 truncate">{host() ?? t('preview.view_original')}</span>
                          <ExternalLink class="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </Show>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <ReaderSettingsPopover />
                    <Button
                      size="xs"
                      variant={drawerOpen() && drawerTab() === 'highlights' ? 'primary' : 'outline'}
                      onClick={() => openPanel('highlights')}
                    >
                      <Highlighter class="h-3.5 w-3.5" aria-hidden="true" />
                      <span class="hidden sm:inline">{t('common.highlights')}</span>
                      <Show when={highlights().length > 0}>
                        <Badge variant="secondary" class="px-1.5 py-0 text-[10px]">
                          {highlights().length}
                        </Badge>
                      </Show>
                    </Button>
                    <Button
                      size="xs"
                      variant={drawerOpen() && drawerTab() === 'note' ? 'primary' : 'outline'}
                      onClick={() => openPanel('note')}
                    >
                      <PenLine class="h-3.5 w-3.5" aria-hidden="true" />
                      <span class="hidden sm:inline">{t('common.note')}</span>
                    </Button>
                    <Button
                      size="xs"
                      variant={drawerOpen() && drawerTab() === 'ai' ? 'primary' : 'outline'}
                      onClick={() => openPanel('ai')}
                    >
                      <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
                      <span class="hidden sm:inline">{t('common.summary')}</span>
                    </Button>
                    <Button
                      size="xs"
                      variant={drawerOpen() && drawerTab() === 'attachments' ? 'primary' : 'outline'}
                      onClick={() => openPanel('attachments')}
                    >
                      <Paperclip class="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      label={bm().favourited ? t('actions.unfavorite') : t('actions.favorite')}
                      onClick={() => void toggleFavorite(bm())}
                      class={bm().favourited ? 'text-warning' : undefined}
                    >
                      <Star class={cn('h-4 w-4', bm().favourited ? 'fill-current' : undefined)} aria-hidden="true" />
                    </IconButton>
                    <Button
                      size="xs"
                      variant={bm().archived ? 'outline' : 'secondary'}
                      onClick={() => void finishAndArchive(bm())}
                    >
                      <Show when={!bm().archived} fallback={<Archive class="h-3.5 w-3.5" aria-hidden="true" />}>
                        <CheckCheck class="h-3.5 w-3.5" aria-hidden="true" />
                      </Show>
                      <span class="hidden md:inline">
                        {bm().archived ? t('preview.restore_archived') : t('preview.finish_and_archive')}
                      </span>
                    </Button>
                  </div>
                </header>

                <div class="grid items-start gap-6 lg:grid-cols-12">
                  <article
                    class={cn(
                      'mx-auto w-full max-w-3xl space-y-5 rounded-[var(--radius-xl)] border border-border bg-surface p-5 sm:p-8',
                      drawerOpen() ? 'lg:col-span-8' : 'lg:col-span-12',
                    )}
                  >
                    <ScrollProgressTracker bookmarkId={bm().id} contentElement={articleEl} />

                    <header class="space-y-3 border-b border-border pb-5">
                      <h1 class="text-2xl font-bold tracking-tight text-text sm:text-3xl">
                        {getBookmarkTitle(bm(), t('common.untitled'))}
                      </h1>
                      <div class="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <Show when={host()}>{hostname => <span>{hostname()}</span>}</Show>
                        <span>{t('preview.saved_on', { date: formatShortDate(bm().createdAt) })}</span>
                        <Show when={authorName()}>
                          {author => <span>{t('preview.by_author', { author: author() })}</span>}
                        </Show>
                        <Show when={publishedDate()}>
                          {published => (
                            <span>{t('preview.published_on', { date: formatShortDate(published()) })}</span>
                          )}
                        </Show>
                      </div>
                      <Show when={bannerImg()}>
                        {img => (
                          <img
                            src={img().src}
                            alt={getBookmarkTitle(bm(), t('common.untitled'))}
                            class="max-h-72 w-full rounded-[var(--radius-lg)] object-cover"
                          />
                        )}
                      </Show>
                    </header>

                    <ReaderArticleBody
                      bookmark={bm()}
                      html={htmlContent()}
                      htmlLoading={fallbackHtmlQuery.isLoading()}
                      highlights={highlights()}
                      activeHighlightId={activeHighlightId()}
                      proseStyle={proseStyle()}
                      onRef={setArticleEl}
                      onSelectHighlight={id => {
                        setActiveHighlightId(id)
                        setDrawerTab('highlights')
                        setDrawerOpen(true)
                      }}
                      onHighlightCreated={created => {
                        setActiveHighlightId(created.id)
                        void highlightsQuery.refetch()
                      }}
                    />
                  </article>

                  <Show when={drawerOpen()}>
                    <aside
                      aria-label={t('preview.tabs.details')}
                      class="sticky top-28 space-y-4 rounded-[var(--radius-xl)] border border-border bg-surface p-4 shadow-sm lg:col-span-4"
                    >
                      <div class="flex items-center justify-between">
                        <span class="text-sm font-semibold text-text">{t('preview.tabs.details')}</span>
                        <IconButton
                          size="xs"
                          variant="ghost"
                          label={t('actions.close')}
                          onClick={() => setDrawerOpen(false)}
                        >
                          <X class="h-4 w-4" aria-hidden="true" />
                        </IconButton>
                      </div>

                      <Tabs
                        value={drawerTab()}
                        onValueChange={next =>
                          setDrawerTab(next === 'note' || next === 'ai' || next === 'attachments' ? next : 'highlights')
                        }
                      >
                        <TabList class="grid w-full grid-cols-4">
                          <TabTrigger value="highlights" class="px-2 text-xs">
                            {t('common.highlights')}
                          </TabTrigger>
                          <TabTrigger value="note" class="px-2 text-xs">
                            {t('common.note')}
                          </TabTrigger>
                          <TabTrigger value="ai" class="px-2 text-xs">
                            {t('common.summary')}
                          </TabTrigger>
                          <TabTrigger value="attachments" class="px-2 text-xs">
                            {t('common.attachments')}
                          </TabTrigger>
                        </TabList>

                        <TabContent value="highlights">
                          <HighlightsBox
                            bookmarkId={bm().id}
                            highlights={highlights()}
                            activeHighlightId={activeHighlightId()}
                            onSelectHighlight={item => setActiveHighlightId(item.id)}
                            onChanged={() => void highlightsQuery.refetch()}
                          />
                        </TabContent>

                        <TabContent value="note">
                          <NoteEditor bookmarkId={bm().id} initialNote={bm().note ?? ''} />
                        </TabContent>

                        <TabContent value="ai" class="space-y-4">
                          <SummarizeBookmarkArea bookmark={bm()} onUpdated={() => void bookmarkQuery.refetch()} />
                          <div class="space-y-2">
                            <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">
                              {t('common.tags')}
                            </span>
                            <BookmarkTagsEditor
                              bookmarkId={bm().id}
                              tags={bm().tags}
                              onUpdated={() => void bookmarkQuery.refetch()}
                            />
                          </div>
                          <BookmarkListsField bookmarkId={bm().id} />
                        </TabContent>

                        <TabContent value="attachments">
                          <AttachmentBox bookmark={bm()} onChanged={() => void bookmarkQuery.refetch()} />
                        </TabContent>
                      </Tabs>
                    </aside>
                  </Show>
                </div>
              </>
            )
          }}
        </Show>
      </Show>
    </div>
  )
}
