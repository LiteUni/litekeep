import type { ZBookmarkSearchMode, ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search/query-parser'
import { Folder, History, Search, Sparkles, Tag, X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { bookmarksApi, createInfiniteQuery, createQuery, listsApi, tagsApi } from '@/api'
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger, Select } from '@/components/ui'
import { BookmarksWorkspace, getErrorMessage } from '@/features/bookmarks'
import { EditListModal } from '@/features/collections'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { useSearchParams } from '@/router'
import { useClientConfig } from '@/session'
import { QueryExplainer } from './query-explainer'
import {
  hasFilterToken,
  loadRecentSearches,
  normalizeQueryForApi,
  pushRecentSearch,
  quoteSearchIdent,
  toggleFilterToken,
} from './search-query-chips'

const quickFilterChips: { token: string; label: string }[] = [
  { token: 'is:fav', label: 'is:fav' },
  { token: 'is:archived', label: 'is:archived' },
  { token: 'type:link', label: 'type:link' },
  { token: 'type:text', label: 'type:text' },
  { token: 'type:media', label: 'type:media' },
  { token: 'has:notes', label: 'has:notes' },
  { token: 'has:highlights', label: 'has:highlights' },
]

export function SearchPage(): JSX.Element {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { config } = useClientConfig()

  const initialQ = untrack(() => (typeof searchParams.q === 'string' ? searchParams.q : ''))
  const [inputValue, setInputValue] = createSignal(initialQ)
  const [debouncedQuery, setDebouncedQuery] = createSignal(initialQ.trim())
  const [searchMode, setSearchMode] = createSignal<ZBookmarkSearchMode>('fts')
  const [sortOrder, setSortOrder] = createSignal<ZSortOrder>('relevance')
  const [recentSearches, setRecentSearches] = createSignal<string[]>(loadRecentSearches())
  const [focusedInput, setFocusedInput] = createSignal(false)
  const [saveListOpen, setSaveListOpen] = createSignal(false)
  const [tagMenuOpen, setTagMenuOpen] = createSignal(false)
  const [listMenuOpen, setListMenuOpen] = createSignal(false)

  let searchInputRef: HTMLInputElement | undefined
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => (typeof searchParams.q === 'string' ? searchParams.q : ''),
    urlQuery => {
      if (urlQuery !== untrack(inputValue)) {
        setInputValue(urlQuery)
        setDebouncedQuery(urlQuery.trim())
      }
    },
  )

  function applyQueryImmediate(next: string): void {
    setInputValue(next)
    setDebouncedQuery(next.trim())
    setSearchParams({ q: next.trim().length > 0 ? next : null })
    if (next.trim().length > 0) {
      setRecentSearches(pushRecentSearch(next.trim()))
    }
  }

  function handleTyping(next: string): void {
    setInputValue(next)
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer)
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined
      setDebouncedQuery(next.trim())
      setSearchParams({ q: next.trim().length > 0 ? next : null })
    }, 220)
  }

  onSettled(() => {
    function handleSlashKey(event: KeyboardEvent): void {
      if (
        event.key === '/' &&
        document.activeElement !== searchInputRef &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault()
        searchInputRef?.focus()
      }
    }
    window.addEventListener('keydown', handleSlashKey)
    return () => {
      window.removeEventListener('keydown', handleSlashKey)
      if (debounceTimer !== undefined) {
        clearTimeout(debounceTimer)
      }
    }
  })

  const tagsQuery = createQuery({
    key: ['tags', 'search-chips'] as const,
    fetcher: async () => tagsApi.list({ limit: 200 }),
  })

  const listsQuery = createQuery({
    key: ['lists'] as const,
    fetcher: async () => listsApi.list(),
  })

  const apiQueryText = createMemo(() => normalizeQueryForApi(debouncedQuery()))
  const activeSort = (): ZSortOrder =>
    apiQueryText().length > 0 ? sortOrder() : sortOrder() === 'relevance' ? 'desc' : sortOrder()

  const searchQuery = createInfiniteQuery({
    key: () => ['bookmarks', 'search', apiQueryText(), searchMode(), activeSort()] as const,
    enabled: () => apiQueryText().length > 0,
    fetcher: async (cursor, signal) =>
      bookmarksApi.search(
        {
          q: apiQueryText(),
          cursor: cursor ?? undefined,
          limit: 30,
          sortOrder: activeSort(),
          searchMode: searchMode(),
          includeContent: true,
        },
        signal,
      ),
    getNextCursor: last => last.nextCursor,
  })

  const browseQuery = createInfiniteQuery({
    key: () => ['bookmarks', 'search-empty', activeSort()] as const,
    enabled: () => apiQueryText().length === 0,
    fetcher: async (cursor, signal) =>
      bookmarksApi.list(
        {
          archived: false,
          cursor: cursor ?? undefined,
          limit: 30,
          sortOrder: activeSort() === 'relevance' ? 'desc' : activeSort(),
          includeContent: true,
        },
        signal,
      ),
    getNextCursor: last => last.nextCursor,
  })

  const activeQuery = () => (apiQueryText().length > 0 ? searchQuery : browseQuery)
  const bookmarks = createMemo(() =>
    activeQuery()
      .pages()
      .flatMap(page => page.bookmarks),
  )

  const canSaveAsSmartList = createMemo(() => {
    const q = apiQueryText()
    if (q.length === 0) {
      return false
    }
    const parsed = parseSearchQuery(q)
    return parsed.result === 'full' && parsed.matcher !== undefined && parsed.text.trim().length === 0
  })

  const placeholderText = () => {
    if (searchMode() === 'hybrid') {
      return t('search.hybrid_placeholder')
    }
    if (searchMode() === 'semantic') {
      return t('search.semantic_placeholder')
    }
    return t('search.keyword_placeholder')
  }

  return (
    <div class="space-y-5">
      <div class="space-y-3 rounded-[var(--radius-xl)] border border-border bg-surface p-4 shadow-xs">
        <form
          onSubmit={event => {
            event.preventDefault()
            applyQueryImmediate(inputValue())
            setFocusedInput(false)
          }}
          class="flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <div class="relative flex-1">
            <Search
              class="pointer-events-none absolute inset-y-0 start-3 my-auto h-4 w-4 text-text-muted"
              aria-hidden="true"
            />
            <input
              ref={el => {
                searchInputRef = el
              }}
              type="search"
              value={inputValue()}
              placeholder={placeholderText()}
              aria-label={t('shell.search')}
              onFocus={() => setFocusedInput(true)}
              onBlur={() => setTimeout(setFocusedInput, 150, false)}
              onInput={event => handleTyping(event.currentTarget.value)}
              class="lk-field-input h-10 w-full rounded-[var(--radius-md)] border border-border bg-bg ps-9 pe-9 text-sm text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
            />
            <Show when={inputValue().length > 0}>
              <div class="absolute inset-y-0 end-1.5 flex items-center">
                <IconButton
                  size="xs"
                  variant="ghost"
                  label={t('highlights.clear_filter')}
                  onClick={() => applyQueryImmediate('')}
                >
                  <X class="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            </Show>

            <Show when={focusedInput() && inputValue().trim().length === 0 && recentSearches().length > 0}>
              <div class="absolute start-0 end-0 top-full z-30 mt-1 rounded-[var(--radius-lg)] border border-border bg-surface-elevated p-2 shadow-md">
                <p class="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  {t('search.history')}
                </p>
                <div class="space-y-0.5">
                  <For each={recentSearches()}>
                    {item => (
                      <button
                        type="button"
                        onMouseDown={event => {
                          event.preventDefault()
                          applyQueryImmediate(item)
                          setFocusedInput(false)
                        }}
                        class="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-start text-xs text-text hover:bg-surface-hover"
                      >
                        <History class="h-3.5 w-3.5 text-text-muted shrink-0" aria-hidden="true" />
                        <span class="truncate font-mono">{item}</span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>

          <Show when={config().search.semanticSearchEnabled}>
            <Select
              aria-label={t('search.mode_label')}
              value={searchMode()}
              onChange={event => setSearchMode(event.currentTarget.value as ZBookmarkSearchMode)}
              options={[
                { value: 'fts', label: t('search.mode_keyword') },
                { value: 'hybrid', label: t('search.mode_hybrid') },
                { value: 'semantic', label: t('search.mode_semantic') },
              ]}
              containerClass="sm:w-36"
            />
          </Show>

          <Show when={canSaveAsSmartList()}>
            <Button size="sm" variant="outline" onClick={() => setSaveListOpen(true)}>
              <Sparkles class="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>{t('lists.new_smart_list')}</span>
            </Button>
          </Show>
        </form>

        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('search.filters')}>
          <For each={quickFilterChips}>
            {chip => {
              const active = () => hasFilterToken(inputValue(), chip.token)
              return (
                <button
                  type="button"
                  aria-pressed={active() ? 'true' : 'false'}
                  onClick={() => applyQueryImmediate(toggleFilterToken(inputValue(), chip.token))}
                  class={cn(
                    'inline-flex h-7 items-center rounded-full border px-2.5 font-mono text-xs font-medium transition-colors',
                    active()
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-surface-muted/50 text-text-muted hover:border-border-strong hover:text-text',
                  )}
                >
                  {chip.label}
                </button>
              )
            }}
          </For>

          <Popover open={tagMenuOpen()} onOpenChange={setTagMenuOpen}>
            <PopoverTrigger class="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface-muted/50 px-2.5 text-xs font-medium text-text-muted hover:border-border-strong hover:text-text">
              <Tag class="h-3 w-3" aria-hidden="true" />
              <span>#tag</span>
            </PopoverTrigger>
            <PopoverContent align="start" class="w-56 max-h-60 overflow-y-auto p-1.5">
              <Show
                when={(tagsQuery.data()?.tags ?? []).length > 0}
                fallback={<p class="px-2 py-3 text-xs text-text-muted">{t('tags.none_found')}</p>}
              >
                <For each={(tagsQuery.data()?.tags ?? []).slice(0, 40)}>
                  {tag => {
                    const token = `#${quoteSearchIdent(tag.name)}`
                    const active = () => hasFilterToken(inputValue(), token)
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          applyQueryImmediate(toggleFilterToken(inputValue(), token))
                          setTagMenuOpen(false)
                        }}
                        class={cn(
                          'flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs',
                          active() ? 'bg-accent-soft text-accent font-medium' : 'text-text hover:bg-surface-hover',
                        )}
                      >
                        <span class="truncate">#{tag.name}</span>
                        <Show when={tag.numBookmarks !== undefined}>
                          <span class="text-text-subtle">{tag.numBookmarks}</span>
                        </Show>
                      </button>
                    )
                  }}
                </For>
              </Show>
            </PopoverContent>
          </Popover>

          <Popover open={listMenuOpen()} onOpenChange={setListMenuOpen}>
            <PopoverTrigger class="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface-muted/50 px-2.5 text-xs font-medium text-text-muted hover:border-border-strong hover:text-text">
              <Folder class="h-3 w-3" aria-hidden="true" />
              <span>list:...</span>
            </PopoverTrigger>
            <PopoverContent align="start" class="w-56 max-h-60 overflow-y-auto p-1.5">
              <Show
                when={(listsQuery.data()?.lists ?? []).length > 0}
                fallback={<p class="px-2 py-3 text-xs text-text-muted">{t('lists.builder.lists_none_found')}</p>}
              >
                <For each={listsQuery.data()?.lists ?? []}>
                  {list => {
                    const token = `list:${quoteSearchIdent(list.name)}`
                    const active = () => hasFilterToken(inputValue(), token)
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          applyQueryImmediate(toggleFilterToken(inputValue(), token))
                          setListMenuOpen(false)
                        }}
                        class={cn(
                          'flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs',
                          active() ? 'bg-accent-soft text-accent font-medium' : 'text-text hover:bg-surface-hover',
                        )}
                      >
                        <span>{list.icon}</span>
                        <span class="truncate">{list.name}</span>
                      </button>
                    )
                  }}
                </For>
              </Show>
            </PopoverContent>
          </Popover>
        </div>

        <QueryExplainer query={debouncedQuery()} />
      </div>

      <BookmarksWorkspace
        title={t('shell.search')}
        icon={<Search class="h-4 w-4" aria-hidden="true" />}
        bookmarks={bookmarks()}
        isLoading={activeQuery().isLoading()}
        error={getErrorMessage(activeQuery().error())}
        hasNextPage={activeQuery().hasNextPage()}
        isFetchingNextPage={activeQuery().isFetchingNextPage()}
        onLoadMore={() => void activeQuery().fetchNextPage()}
        onRetry={() => void activeQuery().refetch()}
        onChanged={() => void activeQuery().refetch()}
        sortOrder={activeSort()}
        onSortOrderChange={setSortOrder}
        allowRelevance={apiQueryText().length > 0}
        emptyIcon={<Search class="h-5 w-5" aria-hidden="true" />}
        emptyTitle={t('search.no_results_title')}
        emptyDescription={t('search.no_results_description')}
      />

      <EditListModal
        open={saveListOpen()}
        onOpenChange={setSaveListOpen}
        initialType="smart"
        initialQuery={apiQueryText()}
      />
    </div>
  )
}
