import type { ZPublicBookmark, ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { ExternalLink, Rss } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { createInfiniteQuery, createQuery, listsApi } from '@/api'
import { Badge, Button, EmptyState, LitekeepLogo, MarkdownView, Skeleton } from '@/components/ui'
import {
  getBookmarkHostname,
  getBookmarkTitle,
  getBookmarkUrl,
  getPublicBookmarkImageSrc,
  SortOrderMenu,
} from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { useParams, useSearchParams } from '@/router'

function PublicBookmarkCard(props: { bookmark: ZPublicBookmark; token?: string }): JSX.Element {
  const { t } = useTranslation()
  const [noteExpanded, setNoteExpanded] = createSignal(false)
  const previewImg = () => getPublicBookmarkImageSrc(props.bookmark, props.token)
  const title = () => getBookmarkTitle(props.bookmark, t('common.untitled'))
  const url = () => getBookmarkUrl(props.bookmark)
  const host = () => getBookmarkHostname(props.bookmark)

  return (
    <article class="flex flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface shadow-2xs">
      <Show when={previewImg()}>
        {src => (
          <div class="aspect-[16/10] w-full overflow-hidden bg-surface-muted">
            <img src={src()} alt={title()} loading="lazy" class="h-full w-full object-cover" />
          </div>
        )}
      </Show>

      <Show when={props.bookmark.content.type === 'text'}>
        <div class="max-h-48 overflow-hidden border-b border-border/60 bg-surface-muted/40 p-4">
          <MarkdownView
            content={props.bookmark.content.type === 'text' ? props.bookmark.content.text : ''}
            class="line-clamp-6 text-xs"
          />
        </div>
      </Show>

      <div class="flex flex-1 flex-col justify-between gap-3 p-4">
        <div class="space-y-1.5">
          <div class="flex items-start justify-between gap-2">
            <h3 class="line-clamp-2 text-sm font-semibold text-text">{title()}</h3>
            <Show when={url()}>
              {href => (
                <a
                  href={href()}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('actions.open_original')}
                  class="shrink-0 rounded-[var(--radius-sm)] p-1 text-text-muted hover:bg-surface-hover hover:text-text"
                >
                  <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </Show>
          </div>

          <Show when={props.bookmark.description}>
            {desc => (
              <div class="space-y-1">
                <p
                  class={
                    noteExpanded()
                      ? 'whitespace-pre-wrap text-xs text-text-muted'
                      : 'line-clamp-2 text-xs text-text-muted'
                  }
                >
                  {desc()}
                </p>
                <Show when={!noteExpanded() && desc().length > 100}>
                  <button
                    type="button"
                    onClick={() => setNoteExpanded(true)}
                    class="text-[11px] font-medium text-accent hover:underline"
                  >
                    {t('public_lists.expand_note')}
                  </button>
                </Show>
              </div>
            )}
          </Show>

          <Show when={props.bookmark.tags.length > 0}>
            <div class="flex flex-wrap gap-1 pt-1">
              <For each={props.bookmark.tags}>
                {tag => (
                  <Badge variant="secondary" class="text-[11px]">
                    #{tag}
                  </Badge>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-border/50 pt-2 text-xs text-text-subtle">
          <span class="truncate">{host() ?? ''}</span>
          <time class="shrink-0 tabular-nums">{formatShortDate(props.bookmark.createdAt)}</time>
        </div>
      </div>
    </article>
  )
}

export function PublicListPage(): JSX.Element {
  const { t } = useTranslation()
  const params = useParams<{ listId: string }>()
  const [searchParams] = useSearchParams()
  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('desc')

  const listId = () => params.listId ?? ''
  const token = () => (typeof searchParams.token === 'string' ? searchParams.token : undefined)

  const metaQuery = createQuery({
    key: () => ['public-list', listId(), token() ?? ''] as const,
    enabled: () => listId().length > 0,
    fetcher: async () => listsApi.publicMeta(listId(), token()),
  })

  const bookmarksQuery = createInfiniteQuery({
    key: () => ['public-list', 'bookmarks', listId(), sortOrder(), token() ?? ''] as const,
    enabled: () => listId().length > 0,
    fetcher: async cursor =>
      listsApi.publicBookmarks(listId(), {
        cursor: cursor ?? undefined,
        limit: 30,
        sortOrder: sortOrder(),
        token: token(),
      }),
    getNextCursor: last => last.nextCursor,
  })

  const bookmarks = createMemo(() => bookmarksQuery.pages().flatMap(page => page.bookmarks))
  const listHeader = () => bookmarksQuery.pages()[0]?.list
  const rssHref = () =>
    token() !== undefined
      ? `/api/v1/rss/lists/${listId()}?token=${encodeURIComponent(token()!)}`
      : `/api/v1/rss/lists/${listId()}`

  return (
    <div class="min-h-dvh bg-bg text-text">
      <header class="border-b border-border bg-surface">
        <div class="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <LitekeepLogo height={24} />
          <a
            href={rssHref()}
            class="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-surface-hover"
          >
            <Rss class="h-3.5 w-3.5 text-warning" aria-hidden="true" />
            <span>{t('public_lists.rss_feed')}</span>
          </a>
        </div>
      </header>

      <main class="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <Show
          when={!metaQuery.isLoading()}
          fallback={
            <div class="space-y-4">
              <Skeleton class="h-20 w-full rounded-[var(--radius-xl)]" />
              <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Skeleton class="h-56 w-full rounded-[var(--radius-xl)]" />
                <Skeleton class="h-56 w-full rounded-[var(--radius-xl)]" />
              </div>
            </div>
          }
        >
          <Show
            when={metaQuery.data()}
            fallback={
              <EmptyState
                title={t('public_lists.not_found_title')}
                description={t('public_lists.not_found_description')}
              />
            }
          >
            {meta => (
              <>
                <div class="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
                  <div class="flex items-start gap-3">
                    <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-lg)] bg-surface-muted text-2xl">
                      {meta().icon}
                    </span>
                    <div class="space-y-1">
                      <h1 class="text-2xl font-bold tracking-tight text-text">{meta().name}</h1>
                      <Show when={meta().description}>{desc => <p class="text-sm text-text-muted">{desc()}</p>}</Show>
                      <div class="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <Show when={meta().ownerName}>
                          {owner => (
                            <span>
                              {t('public_lists.created_by')} {owner()}
                            </span>
                          )}
                        </Show>
                        <Show when={listHeader()?.numItems !== undefined}>
                          <Badge variant="secondary">
                            {t('public_lists.bookmark_count', {
                              count: listHeader()?.numItems ?? 0,
                            })}
                          </Badge>
                        </Show>
                      </div>
                    </div>
                  </div>

                  <SortOrderMenu
                    value={sortOrder()}
                    onChange={next => {
                      if (next !== 'relevance') {
                        setSortOrder(next)
                      }
                    }}
                  />
                </div>

                <Show
                  when={bookmarks().length > 0 || bookmarksQuery.isLoading()}
                  fallback={<EmptyState title={t('public_lists.empty_title')} />}
                >
                  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <For each={bookmarks()}>{bm => <PublicBookmarkCard bookmark={bm} token={token()} />}</For>
                  </div>
                </Show>

                <Show when={bookmarksQuery.hasNextPage()}>
                  <div class="flex justify-center pt-2">
                    <Button
                      variant="outline"
                      loading={bookmarksQuery.isFetchingNextPage()}
                      onClick={() => void bookmarksQuery.fetchNextPage()}
                    >
                      {t('actions.load_more')}
                    </Button>
                  </div>
                </Show>
              </>
            )}
          </Show>
        </Show>
      </main>
    </div>
  )
}
