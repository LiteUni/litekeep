import type { Matcher } from '@liteuni/litekeep-shared/schemas/search'
import type { JSX } from '@solidjs/web'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search/query-parser'
import { AlertCircle, CheckCircle2, Plus, Sparkles, X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { createQuery, listsApi, tagsApi } from '@/api'
import { Alert, Badge, Button, Select, Spinner } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'

type TriState = 'any' | 'yes' | 'no'
type AgeOption = '' | '<7d' | '<30d' | '<1y' | '>30d' | '>1y'

interface BuilderTagItem {
  name: string
  inverse: boolean
}

interface BuilderListItem {
  name: string
  inverse: boolean
}

interface BuilderState {
  favourited: TriState
  archived: TriState
  age: AgeOption
  title: string
  url: string
  tags: BuilderTagItem[]
  lists: BuilderListItem[]
  unsupported: boolean
}

const supportedAgeKeys = new Set<AgeOption>(['<7d', '<30d', '<1y', '>30d', '>1y'])

function quoteIfNeeded(raw: string): string {
  return /\s/.test(raw) ? `"${raw.replace(/"/g, '')}"` : raw
}

function applyAgeNode(node: Extract<Matcher, { type: 'age' }>, state: BuilderState): boolean {
  const prefix = node.relativeDate.direction === 'newer' ? '<' : '>'
  const key = `${prefix}${node.relativeDate.amount}${node.relativeDate.unit}` as AgeOption
  if (!supportedAgeKeys.has(key)) {
    return false
  }
  state.age = key
  return true
}

function applyNodeToBuilder(node: Matcher, state: BuilderState): boolean {
  if (node.type === 'favourited') {
    state.favourited = node.favourited ? 'yes' : 'no'
    return true
  }
  if (node.type === 'archived') {
    state.archived = node.archived ? 'yes' : 'no'
    return true
  }
  if (node.type === 'title') {
    if (node.inverse) {
      return false
    }
    state.title = node.title
    return true
  }
  if (node.type === 'url') {
    if (node.inverse) {
      return false
    }
    state.url = node.url
    return true
  }
  if (node.type === 'tagName') {
    state.tags.push({ name: node.tagName, inverse: node.inverse })
    return true
  }
  if (node.type === 'listName') {
    state.lists.push({ name: node.listName, inverse: node.inverse })
    return true
  }
  if (node.type === 'age') {
    return applyAgeNode(node, state)
  }
  return false
}

function parseQueryIntoBuilder(query: string): BuilderState {
  const empty: BuilderState = {
    favourited: 'any',
    archived: 'any',
    age: '',
    title: '',
    url: '',
    tags: [],
    lists: [],
    unsupported: false,
  }
  if (query.trim().length === 0) {
    return empty
  }
  const parsed = parseSearchQuery(query)
  if (parsed.result !== 'full' || parsed.text.length > 0 || !parsed.matcher) {
    return { ...empty, unsupported: true }
  }
  const leaves: Matcher[] = parsed.matcher.type === 'and' ? parsed.matcher.matchers : [parsed.matcher]
  const next: BuilderState = { ...empty, tags: [], lists: [] }
  for (const node of leaves) {
    if (!applyNodeToBuilder(node, next)) {
      return { ...empty, unsupported: true }
    }
  }
  return next
}

function serializeBuilderState(state: BuilderState): string {
  const tokens: string[] = []
  if (state.favourited === 'yes') {
    tokens.push('is:fav')
  } else if (state.favourited === 'no') {
    tokens.push('-is:fav')
  }
  if (state.archived === 'yes') {
    tokens.push('is:archived')
  } else if (state.archived === 'no') {
    tokens.push('-is:archived')
  }
  if (state.age.length > 0) {
    tokens.push(`age:${state.age}`)
  }
  if (state.title.trim().length > 0) {
    tokens.push(`title:${quoteIfNeeded(state.title.trim())}`)
  }
  if (state.url.trim().length > 0) {
    tokens.push(`url:${quoteIfNeeded(state.url.trim())}`)
  }
  for (const tag of state.tags) {
    tokens.push(`${tag.inverse ? '-' : ''}tag:${quoteIfNeeded(tag.name)}`)
  }
  for (const list of state.lists) {
    tokens.push(`${list.inverse ? '-' : ''}list:${quoteIfNeeded(list.name)}`)
  }
  return tokens.join(' ')
}

function SmartListPreview(props: { query: string }): JSX.Element {
  const { t } = useTranslation()
  const [debouncedQuery, setDebouncedQuery] = createSignal(untrack(() => props.query.trim()))
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => props.query.trim(),
    next => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      timer = setTimeout(setDebouncedQuery, 350, next)
    },
  )

  onSettled(() => {
    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  })

  const validation = createMemo(() => {
    const q = debouncedQuery()
    if (q.length === 0) {
      return { state: 'empty' as const }
    }
    const parsed = parseSearchQuery(q)
    if (parsed.result !== 'full') {
      return { state: 'invalid' as const, text: parsed.text }
    }
    if (parsed.text.trim().length > 0) {
      return { state: 'plain' as const, text: parsed.text }
    }
    return { state: 'valid' as const, query: q }
  })

  const previewQuery = createQuery({
    key: () => ['lists', 'preview-smart-query', debouncedQuery()] as const,
    enabled: () => validation().state === 'valid',
    fetcher: async () => listsApi.previewSmartQuery(debouncedQuery()),
  })

  return (
    <div class="rounded-[var(--radius-lg)] border border-border bg-surface-muted/40 p-3 text-xs">
      <Show when={validation().state === 'empty'}>
        <p class="text-text-muted">{t('lists.preview.empty_query')}</p>
      </Show>
      <Show when={validation().state === 'invalid'}>
        <p class="flex items-center gap-1.5 text-danger">
          <AlertCircle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('lists.preview.fix_query')}</span>
        </p>
      </Show>
      <Show when={validation().state === 'plain'}>
        <p class="flex items-center gap-1.5 text-danger">
          <AlertCircle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {t('lists.query_plain_text', {
              text: validation().state === 'plain' ? (validation() as { text: string }).text : '',
            })}
          </span>
        </p>
      </Show>
      <Show when={validation().state === 'valid'}>
        <Show
          when={!previewQuery.isLoading()}
          fallback={
            <div class="flex items-center gap-2 text-text-muted">
              <Spinner size="xs" />
              <span>{t('lists.preview.checking')}</span>
            </div>
          }
        >
          <Show
            when={previewQuery.error() === undefined || previewQuery.error() === null}
            fallback={<p class="text-danger">{t('lists.preview.failed')}</p>}
          >
            <Show when={previewQuery.data()}>
              {data => (
                <div class="space-y-1.5">
                  <div class="flex items-center gap-1.5 font-medium text-text">
                    <CheckCircle2 class="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                    <span>{t('lists.preview.count', { count: data().count })}</span>
                  </div>
                  <Show
                    when={data().sample.length > 0}
                    fallback={<p class="text-text-muted">{t('lists.preview.no_matches_description')}</p>}
                  >
                    <ul class="list-disc space-y-0.5 ps-5 text-text-muted">
                      <For each={data().sample}>{item => <li class="truncate">{item.title ?? item.id}</li>}</For>
                    </ul>
                  </Show>
                </div>
              )}
            </Show>
          </Show>
        </Show>
      </Show>
    </div>
  )
}

export function SmartListQueryBuilder(props: {
  query: string
  onChange: (next: string) => void
  showRawToggle?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const parsedState = createMemo(() => parseQueryIntoBuilder(props.query))
  const [showRaw, setShowRaw] = createSignal(false)
  const [tagDraft, setTagDraft] = createSignal('')
  const [listDraft, setListDraft] = createSignal('')

  const tagsQuery = createQuery({
    key: ['tags', 'smart-builder'] as const,
    fetcher: async () => tagsApi.list({ limit: 200 }),
  })

  const listsQuery = createQuery({
    key: ['lists'] as const,
    fetcher: async () => listsApi.list(),
  })

  function patchBuilder(patch: Partial<BuilderState>): void {
    const base = parsedState()
    if (base.unsupported) {
      return
    }
    props.onChange(serializeBuilderState({ ...base, ...patch }))
  }

  function addTag(inverse = false): void {
    const clean = tagDraft().trim()
    if (clean.length === 0) {
      return
    }
    const current = parsedState().tags
    if (current.some(item => item.name === clean && item.inverse === inverse)) {
      setTagDraft('')
      return
    }
    patchBuilder({ tags: [...current, { name: clean, inverse }] })
    setTagDraft('')
  }

  function addList(name: string, inverse = false): void {
    if (name.length === 0) {
      return
    }
    const current = parsedState().lists
    if (current.some(item => item.name === name && item.inverse === inverse)) {
      setListDraft('')
      return
    }
    patchBuilder({ lists: [...current, { name, inverse }] })
    setListDraft('')
  }

  return (
    <div class="space-y-3">
      <Show
        when={!parsedState().unsupported}
        fallback={<Alert variant="info">{t('lists.builder.grouped_query')}</Alert>}
      >
        <div class="grid gap-3 sm:grid-cols-3">
          <Select
            label={t('lists.builder.favourited')}
            value={parsedState().favourited}
            onChange={event => patchBuilder({ favourited: event.currentTarget.value as TriState })}
            options={[
              { value: 'any', label: t('lists.builder.any') },
              { value: 'yes', label: t('lists.builder.yes') },
              { value: 'no', label: t('lists.builder.no') },
            ]}
          />
          <Select
            label={t('lists.builder.archived')}
            value={parsedState().archived}
            onChange={event => patchBuilder({ archived: event.currentTarget.value as TriState })}
            options={[
              { value: 'any', label: t('lists.builder.any') },
              { value: 'yes', label: t('lists.builder.yes') },
              { value: 'no', label: t('lists.builder.no') },
            ]}
          />
          <Select
            label={t('lists.builder.age')}
            value={parsedState().age}
            onChange={event => patchBuilder({ age: event.currentTarget.value as AgeOption })}
            options={[
              { value: '', label: t('lists.builder.any') },
              { value: '<7d', label: t('lists.builder.age_options.last_7_days') },
              { value: '<30d', label: t('lists.builder.age_options.last_30_days') },
              { value: '<1y', label: t('lists.builder.age_options.last_year') },
              { value: '>30d', label: t('lists.builder.age_options.over_30_days') },
              { value: '>1y', label: t('lists.builder.age_options.over_a_year') },
            ]}
          />
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1">
            <label class="block text-xs font-medium text-text-muted">{t('lists.builder.title')}</label>
            <input
              type="text"
              value={parsedState().title}
              placeholder={t('lists.builder.title_placeholder')}
              onInput={event => patchBuilder({ title: event.currentTarget.value })}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>
          <div class="space-y-1">
            <label class="block text-xs font-medium text-text-muted">{t('lists.builder.url')}</label>
            <input
              type="text"
              value={parsedState().url}
              placeholder={t('lists.builder.url_placeholder')}
              onInput={event => patchBuilder({ url: event.currentTarget.value })}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-text-muted">{t('lists.builder.tags')}</span>
          <div class="flex flex-wrap gap-1.5">
            <For each={parsedState().tags}>
              {tag => (
                <Badge variant={tag.inverse ? 'warning' : 'accent'} class="gap-1">
                  <span>
                    {tag.inverse ? `${t('lists.builder.not')} ` : ''}#{tag.name}
                  </span>
                  <button
                    type="button"
                    aria-label={t('actions.remove')}
                    onClick={() =>
                      patchBuilder({
                        tags: parsedState().tags.filter(
                          item => !(item.name === tag.name && item.inverse === tag.inverse),
                        ),
                      })
                    }
                  >
                    <X class="h-3 w-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}
            </For>
          </div>
          <div class="flex items-center gap-2">
            <input
              type="text"
              list="smart-builder-tags-datalist"
              value={tagDraft()}
              placeholder={t('lists.builder.tags_placeholder')}
              onInput={event => setTagDraft(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addTag(false)
                }
              }}
              class="lk-field-input h-8 flex-1 rounded-[var(--radius-md)] border border-border bg-surface px-2.5 text-sm text-text focus:border-accent focus:outline-none"
            />
            <datalist id="smart-builder-tags-datalist">
              <For each={tagsQuery.data()?.tags ?? []}>{tag => <option value={tag.name} />}</For>
            </datalist>
            <Button size="xs" variant="outline" onClick={() => addTag(false)}>
              <Plus class="h-3 w-3" aria-hidden="true" />
              <span>{t('actions.add')}</span>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => addTag(true)}>
              {t('lists.builder.not')}
            </Button>
          </div>
        </div>

        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-text-muted">{t('lists.builder.lists')}</span>
          <div class="flex flex-wrap gap-1.5">
            <For each={parsedState().lists}>
              {list => (
                <Badge variant={list.inverse ? 'warning' : 'secondary'} class="gap-1">
                  <span>
                    {list.inverse ? `${t('lists.builder.not')} ` : ''}
                    {list.name}
                  </span>
                  <button
                    type="button"
                    aria-label={t('actions.remove')}
                    onClick={() =>
                      patchBuilder({
                        lists: parsedState().lists.filter(
                          item => !(item.name === list.name && item.inverse === list.inverse),
                        ),
                      })
                    }
                  >
                    <X class="h-3 w-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}
            </For>
          </div>
          <Select
            value={listDraft()}
            placeholder={t('lists.builder.lists_placeholder')}
            onChange={event => {
              const name = event.currentTarget.value
              if (name.length > 0) {
                addList(name, false)
              }
            }}
            options={(listsQuery.data()?.lists ?? []).map(item => ({
              value: item.name,
              label: `${item.icon} ${item.name}`,
            }))}
          />
        </div>
      </Show>

      <Show when={props.showRawToggle !== false}>
        <button
          type="button"
          onClick={() => setShowRaw(prev => !prev)}
          class="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
        >
          <Sparkles class="h-3 w-3" aria-hidden="true" />
          <span>{t('lists.search_query_toggle')}</span>
        </button>
      </Show>

      <Show when={showRaw() || parsedState().unsupported || props.showRawToggle === false}>
        <div class="space-y-1">
          <label for="smart-raw-query" class="block text-xs font-medium text-text-muted">
            {t('lists.search_query')}
          </label>
          <input
            id="smart-raw-query"
            type="text"
            value={props.query}
            placeholder={t('lists.search_query_placeholder')}
            onInput={event => props.onChange(event.currentTarget.value)}
            class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 font-mono text-xs text-text focus:border-accent focus:outline-none"
          />
          <p class="text-[11px] text-text-muted">{t('lists.smart_list_help')}</p>
        </div>
      </Show>

      <SmartListPreview query={props.query} />
    </div>
  )
}
