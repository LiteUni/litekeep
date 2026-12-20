import type { JSX } from '@solidjs/web'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search/query-parser'
import { AlertCircle, Search } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Badge } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { normalizeQueryForApi, summarizeMatcher } from './search-query-chips'

export function QueryExplainer(props: { query: string }): JSX.Element {
  const { t } = useTranslation()

  const parsed = createMemo(() => {
    const normalized = normalizeQueryForApi(props.query.trim())
    if (normalized.length === 0) {
      return null
    }
    return parseSearchQuery(normalized)
  })

  const matcherTokens = createMemo(() => {
    const p = parsed()
    if (!p?.matcher) {
      return []
    }
    return summarizeMatcher(p.matcher)
  })

  return (
    <Show when={parsed()}>
      {res => (
        <div class="flex flex-wrap items-center gap-1.5 text-xs">
          <For each={matcherTokens()}>
            {token => (
              <Badge variant="accent">
                <span>{t(token.labelKey)}</span>
                <Show when={token.value}>{val => <span class="font-mono font-semibold">{val()}</span>}</Show>
              </Badge>
            )}
          </For>

          <Show when={res().text.trim().length > 0}>
            <Badge variant="secondary" class="gap-1">
              <Search class="h-3 w-3" aria-hidden="true" />
              <span>
                {t('search.full_text_search')}: “{res().text.trim()}”
              </span>
            </Badge>
          </Show>

          <Show when={res().result === 'invalid'}>
            <Badge variant="warning" class="gap-1">
              <AlertCircle class="h-3 w-3" aria-hidden="true" />
              <span>{t('lists.query_invalid', { text: res().text })}</span>
            </Badge>
          </Show>
        </div>
      )}
    </Show>
  )
}
