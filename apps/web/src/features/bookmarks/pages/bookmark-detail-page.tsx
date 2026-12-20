import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { ArrowLeft, BookOpen, Download, ExternalLink, PanelRightClose, PanelRightOpen, Pencil } from '@lucide/solid'
import { createEffect, createMemo, createSignal, onSettled, Show } from 'solid-js'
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
import { canGoBackInApp, formatShortDate } from '@/lib/format'
import { A, useNavigate, useParams } from '@/router'
import { BookmarkActionBar } from '../components/bookmark-actions'
import { TextNoteEditorDialog } from '../components/bookmark-dialogs'
import { BookmarkTagsEditor } from '../components/tag-list'
import { AttachmentBox } from '../reader/attachment-box'
import { BookmarkHtmlHighlighter } from '../reader/bookmark-html-highlighter'
import { BookmarkListsField } from '../reader/bookmark-lists-field'
import { HighlightsBox } from '../reader/highlights-box'
import { NoteEditor } from '../reader/note-editor'
import { SummarizeBookmarkArea } from '../reader/summarize-area'
import {
  extractYouTubeEmbedUrl,
  getAssetIdByType,
  getBookmarkAssetUrl,
  getBookmarkHostname,
  getBookmarkPreviewImageSrc,
  getBookmarkRefreshMs,
  getBookmarkTitle,
  getBookmarkUrl,
  isBookmarkCrawlFailure,
  isBookmarkCrawling,
} from '../shared/normalize'

export function BookmarkDetailPage(): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = useParams<{ bookmarkId: string }>()
  const bookmarkId = () => params.bookmarkId ?? ''

  const [showDetails, setShowDetails] = createSignal(true)
  const [linkTab, setLinkTab] = createSignal<'reader' | 'overview'>('reader')
  const [noteDialogOpen, setNoteDialogOpen] = createSignal(false)
  const [activeHighlightId, setActiveHighlightId] = createSignal<string | null>(null)

  const bookmarkQuery = createQuery({
    key: () => ['bookmarks', 'detail', bookmarkId()] as const,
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

  let pollTimer: ReturnType<typeof setInterval> | undefined

  function clearPolling(): void {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer)
      pollTimer = undefined
    }
  }

  createEffect(
    () => {
      const bm = bookmarkQuery.data()
      return bm ? getBookmarkRefreshMs(bm) : null
    },
    delay => {
      clearPolling()
      if (delay !== null) {
        pollTimer = setInterval(() => {
          void bookmarkQuery.refetch()
        }, delay)
      }
    },
  )

  onSettled(() => clearPolling)

  const bookmark = () => bookmarkQuery.data()
  const htmlContent = createMemo(() => {
    const bm = bookmark()
    if (!bm || bm.content.type !== 'link') {
      return ''
    }
    return bm.content.htmlContent ?? fallbackHtmlQuery.data()?.content ?? ''
  })

  function goBack(): void {
    if (canGoBackInApp()) {
      navigate(-1)
    } else {
      navigate('/dashboard/bookmarks')
    }
  }

  function ContentPane(innerProps: { item: ZBookmark }): JSX.Element {
    const url = () => getBookmarkUrl(innerProps.item)
    const youtubeEmbed = () => {
      const raw = url()
      return raw !== null ? extractYouTubeEmbedUrl(raw) : null
    }
    const previewImg = () => getBookmarkPreviewImageSrc(innerProps.item)
    const pdfAssetId = () => {
      const { content } = innerProps.item
      if (content.type === 'link') {
        return content.pdfAssetId ?? getAssetIdByType(innerProps.item, 'pdf')
      }
      if (content.type === 'asset' && content.assetType === 'pdf') {
        return content.assetId
      }
      return null
    }
    const archiveAssetId = () => {
      const { content } = innerProps.item
      if (content.type !== 'link') {
        return null
      }
      return content.fullPageArchiveAssetId ?? content.precrawledArchiveAssetId ?? null
    }
    const linkDesc = () =>
      innerProps.item.content.type === 'link' ? (innerProps.item.content.description ?? null) : null

    return (
      <div class="space-y-4">
        <Show when={innerProps.item.content.type === 'link'}>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <Tabs value={linkTab()} onValueChange={next => setLinkTab(next === 'overview' ? 'overview' : 'reader')}>
              <TabList>
                <TabTrigger value="reader">{t('preview.short_views.reader')}</TabTrigger>
                <TabTrigger value="overview">{t('preview.short_views.overview')}</TabTrigger>
              </TabList>
            </Tabs>

            <Show when={isBookmarkCrawling(innerProps.item)}>
              <Badge variant="accent" class="gap-1.5">
                <Spinner size="xs" />
                <span>{t('preview.crawling_in_progress')}</span>
              </Badge>
            </Show>
          </div>

          <Show
            when={linkTab() === 'reader' && htmlContent().length > 0}
            fallback={
              <div class="space-y-4">
                <Show when={youtubeEmbed()}>
                  {embedUrl => (
                    <div class="aspect-video overflow-hidden rounded-[var(--radius-xl)] border border-border bg-black">
                      <iframe
                        src={embedUrl()}
                        title={getBookmarkTitle(innerProps.item, t('common.untitled'))}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowfullscreen
                        class="h-full w-full border-0"
                      />
                    </div>
                  )}
                </Show>

                <Show when={previewImg()}>
                  {img => (
                    <div class="overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface-muted">
                      <img
                        src={img().src}
                        alt={getBookmarkTitle(innerProps.item, t('common.untitled'))}
                        class="max-h-96 w-full object-contain"
                      />
                    </div>
                  )}
                </Show>

                <Show when={linkDesc()}>
                  {desc => (
                    <p class="rounded-[var(--radius-lg)] border border-border bg-surface p-4 text-sm leading-relaxed text-text-muted">
                      {desc()}
                    </p>
                  )}
                </Show>

                <Show when={isBookmarkCrawlFailure(innerProps.item)}>
                  <Alert variant="warning" title={t('preview.fetch_error_title')}>
                    {t('preview.fetch_error_description')}
                  </Alert>
                </Show>

                <div class="flex flex-wrap gap-2">
                  <Show when={pdfAssetId()}>
                    {assetId => (
                      <a
                        href={getBookmarkAssetUrl(assetId(), true)}
                        class="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-surface-hover"
                      >
                        <Download class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.download_pdf_file')}</span>
                      </a>
                    )}
                  </Show>
                  <Show when={archiveAssetId()}>
                    {assetId => (
                      <a
                        href={getBookmarkAssetUrl(assetId(), true)}
                        class="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-surface-hover"
                      >
                        <Download class="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('actions.download_full_page_archive_file')}</span>
                      </a>
                    )}
                  </Show>
                </div>
              </div>
            }
          >
            <div class="rounded-[var(--radius-xl)] border border-border bg-surface p-5 sm:p-7">
              <BookmarkHtmlHighlighter
                bookmarkId={innerProps.item.id}
                html={htmlContent()}
                highlights={highlightsQuery.data()?.highlights ?? []}
                activeHighlightId={activeHighlightId()}
                onHighlightClick={setActiveHighlightId}
                onHighlightCreated={created => {
                  setActiveHighlightId(created.id)
                  void highlightsQuery.refetch()
                }}
              />
            </div>
          </Show>
        </Show>

        <Show when={innerProps.item.content.type === 'text'}>
          <div class="rounded-[var(--radius-xl)] border border-border bg-surface p-5 sm:p-7">
            <div class="mb-4 flex items-center justify-between border-b border-border pb-3">
              <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.note')}</span>
              <Button size="xs" variant="outline" onClick={() => setNoteDialogOpen(true)}>
                <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('actions.edit_note')}</span>
              </Button>
            </div>
            <MarkdownView
              content={innerProps.item.content.type === 'text' ? innerProps.item.content.text : ''}
              class="text-base leading-relaxed"
            />
          </div>
        </Show>

        <Show when={innerProps.item.content.type === 'asset'}>
          <div class="overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface p-4">
            <Show
              when={innerProps.item.content.type === 'asset' && innerProps.item.content.assetType === 'pdf'}
              fallback={
                <Show when={previewImg()}>
                  {img => (
                    <img
                      src={img().src}
                      alt={getBookmarkTitle(innerProps.item, t('common.untitled'))}
                      class="mx-auto max-h-[70vh] rounded-[var(--radius-lg)] object-contain"
                    />
                  )}
                </Show>
              }
            >
              <Show when={pdfAssetId()}>
                {assetId => (
                  <iframe
                    src={getBookmarkAssetUrl(assetId(), false)}
                    title={getBookmarkTitle(innerProps.item, t('common.untitled'))}
                    class="h-[70vh] w-full rounded-[var(--radius-md)] border border-border"
                  />
                )}
              </Show>
            </Show>
          </div>
        </Show>
      </div>
    )
  }

  function DetailsPane(innerProps: { item: ZBookmark }): JSX.Element {
    const url = () => getBookmarkUrl(innerProps.item)
    const host = () => getBookmarkHostname(innerProps.item)
    const author = () => (innerProps.item.content.type === 'link' ? (innerProps.item.content.author ?? null) : null)

    return (
      <div class="space-y-5 rounded-[var(--radius-xl)] border border-border bg-surface p-4 sm:p-5">
        <div class="space-y-2">
          <h2 class="text-lg font-semibold leading-snug text-text">
            {getBookmarkTitle(innerProps.item, t('common.untitled'))}
          </h2>
          <div class="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <Show when={host()}>
              {hostname => (
                <a
                  href={url() ?? '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <span>{hostname()}</span>
                  <ExternalLink class="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </Show>
            <span>{t('preview.saved_on', { date: formatShortDate(innerProps.item.createdAt) })}</span>
          </div>
          <Show when={author()}>
            {authorName => <p class="text-xs text-text-muted">{t('preview.by_author', { author: authorName() })}</p>}
          </Show>
        </div>

        <SummarizeBookmarkArea bookmark={innerProps.item} onUpdated={() => void bookmarkQuery.refetch()} />

        <div class="space-y-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.tags')}</span>
          <BookmarkTagsEditor
            bookmarkId={innerProps.item.id}
            tags={innerProps.item.tags}
            onUpdated={() => void bookmarkQuery.refetch()}
          />
        </div>

        <BookmarkListsField bookmarkId={innerProps.item.id} />

        <NoteEditor bookmarkId={innerProps.item.id} initialNote={innerProps.item.note ?? ''} />

        <div class="space-y-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.highlights')}</span>
          <HighlightsBox
            bookmarkId={innerProps.item.id}
            highlights={highlightsQuery.data()?.highlights ?? []}
            activeHighlightId={activeHighlightId()}
            onSelectHighlight={item => setActiveHighlightId(item.id)}
            onChanged={() => void highlightsQuery.refetch()}
          />
        </div>

        <AttachmentBox bookmark={innerProps.item} onChanged={() => void bookmarkQuery.refetch()} />
      </div>
    )
  }

  return (
    <div class="space-y-4">
      <Show
        when={!bookmarkQuery.isLoading()}
        fallback={
          <div class="space-y-4">
            <Skeleton class="h-12 w-full rounded-[var(--radius-lg)]" />
            <Skeleton class="h-96 w-full rounded-[var(--radius-xl)]" />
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
          {bm => (
            <>
              <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div class="flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={goBack}>
                    <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                    <span>{t('actions.go_back')}</span>
                  </Button>
                  <A href={`/reader/${bm().id}`}>
                    <Button size="sm" variant="secondary">
                      <BookOpen class="h-4 w-4" aria-hidden="true" />
                      <span>{t('preview.immersive_reader')}</span>
                    </Button>
                  </A>
                </div>

                <div class="flex items-center gap-1.5">
                  <BookmarkActionBar
                    bookmark={bm()}
                    onDeleted={() => navigate('/dashboard/bookmarks', { replace: true })}
                    onUpdated={() => void bookmarkQuery.refetch()}
                  />
                  <div class="hidden lg:block">
                    <IconButton
                      size="sm"
                      variant="outline"
                      label={showDetails() ? t('preview.hide_details') : t('preview.show_details')}
                      onClick={() => setShowDetails(prev => !prev)}
                    >
                      <Show when={showDetails()} fallback={<PanelRightOpen class="h-4 w-4" aria-hidden="true" />}>
                        <PanelRightClose class="h-4 w-4" aria-hidden="true" />
                      </Show>
                    </IconButton>
                  </div>
                </div>
              </div>

              <div class="lg:hidden">
                <Tabs defaultValue="content">
                  <TabList class="grid w-full grid-cols-2">
                    <TabTrigger value="content">{t('preview.tabs.content')}</TabTrigger>
                    <TabTrigger value="details">{t('preview.tabs.details')}</TabTrigger>
                  </TabList>
                  <TabContent value="content">
                    <ContentPane item={bm()} />
                  </TabContent>
                  <TabContent value="details">
                    <DetailsPane item={bm()} />
                  </TabContent>
                </Tabs>
              </div>

              <div class="hidden lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
                <div class={showDetails() ? 'lg:col-span-8' : 'lg:col-span-12'}>
                  <ContentPane item={bm()} />
                </div>
                <Show when={showDetails()}>
                  <aside class="lg:col-span-4">
                    <DetailsPane item={bm()} />
                  </aside>
                </Show>
              </div>

              <TextNoteEditorDialog
                bookmark={bm()}
                open={noteDialogOpen()}
                onOpenChange={setNoteDialogOpen}
                onSaved={() => void bookmarkQuery.refetch()}
              />
            </>
          )}
        </Show>
      </Show>
    </div>
  )
}
