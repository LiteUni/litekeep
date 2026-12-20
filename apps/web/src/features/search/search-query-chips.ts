import type { Matcher } from '@liteuni/litekeep-shared/schemas/search'
import { safeJsonParse } from '@/features/bookmarks/shared/normalize'

const searchHistoryStorageKey = 'litekeep.recentSearches'
const maxRecentSearches = 8

export interface QuerySummaryToken {
  labelKey: string
  value?: string
}

export function normalizeQueryForApi(raw: string): string {
  return raw.replace(
    /(^|\s)(-?)type:(link|text|media)(?=\s|$)/gi,
    (_, lead: string, neg: string, kind: string) => `${lead}${neg}is:${kind.toLowerCase()}`,
  )
}

export function quoteSearchIdent(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, '')}"` : value
}

export function hasFilterToken(query: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'i').test(query)) {
    return true
  }
  const normalizedToken = normalizeQueryForApi(token)
  if (normalizedToken === token) {
    return false
  }
  const normEscaped = normalizedToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\s)${normEscaped}(?=\\s|$)`, 'i').test(query)
}

export function toggleFilterToken(query: string, token: string): string {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const alt = normalizeQueryForApi(token)
  const altEscaped = alt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern =
    alt !== token
      ? new RegExp(`(^|\\s)(?:${escaped}|${altEscaped})(?=\\s|$)`, 'gi')
      : new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'gi')

  if (pattern.test(query)) {
    return query.replace(pattern, ' ').replace(/\s+/g, ' ').trim()
  }
  const base = query.trim()
  return base.length > 0 ? `${base} ${token}` : token
}

type LeafFormatter<T extends Matcher['type']> = (node: Extract<Matcher, { type: T }>) => QuerySummaryToken

const leafTokenFormatters: {
  [K in Matcher['type']]?: LeafFormatter<K>
} = {
  favourited: n => ({
    labelKey: n.favourited ? 'search.is_favorited' : 'search.is_not_favorited',
  }),
  archived: n => ({
    labelKey: n.archived ? 'search.is_archived' : 'search.is_not_archived',
  }),
  tagged: n => ({ labelKey: n.tagged ? 'search.has_any_tag' : 'search.has_no_tags' }),
  hasNotes: n => ({ labelKey: n.hasNotes ? 'search.has_notes' : 'search.has_no_notes' }),
  hasHighlights: n => ({
    labelKey: n.hasHighlights ? 'search.has_highlights' : 'search.has_no_highlights',
  }),
  inlist: n => ({ labelKey: n.inList ? 'search.is_in_any_list' : 'search.is_not_in_any_list' }),
  brokenLinks: n => ({
    labelKey: n.brokenLinks ? 'search.is_broken_link' : 'search.is_not_broken_link',
  }),
  tagName: n => ({
    labelKey: n.inverse ? 'search.does_not_have_tag' : 'search.has_tag',
    value: `#${n.tagName}`,
  }),
  listName: n => ({
    labelKey: n.inverse ? 'search.is_not_in_list' : 'search.is_in_list',
    value: n.listName,
  }),
  type: n => ({
    labelKey: n.inverse ? 'search.type_is_not' : 'search.type_is',
    value: n.typeName,
  }),
  url: n => ({
    labelKey: n.inverse ? 'search.url_does_not_contain' : 'search.url_contains',
    value: n.url,
  }),
  title: n => ({
    labelKey: n.inverse ? 'search.title_does_not_contain' : 'search.title_contains',
    value: n.title,
  }),
  rssFeedName: n => ({
    labelKey: n.inverse ? 'search.is_not_from_feed' : 'search.is_from_feed',
    value: n.feedName,
  }),
  source: n => ({
    labelKey: n.inverse ? 'search.is_not_from_source' : 'search.is_from_source',
    value: n.source,
  }),
}

function leafNodeToToken(node: Matcher): QuerySummaryToken | null {
  const formatter = leafTokenFormatters[node.type] as ((item: Matcher) => QuerySummaryToken) | undefined
  return formatter ? formatter(node) : null
}

export function summarizeMatcher(matcher: Matcher): QuerySummaryToken[] {
  const items: QuerySummaryToken[] = []

  function walk(node: Matcher): void {
    if (node.type === 'and' || node.type === 'or') {
      for (const child of node.matchers) {
        walk(child)
      }
      return
    }
    const token = leafNodeToToken(node)
    if (token !== null) {
      items.push(token)
    }
  }

  walk(matcher)
  return items
}

export function loadRecentSearches(): string[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const parsed = safeJsonParse<unknown>(window.localStorage.getItem(searchHistoryStorageKey))
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

export function pushRecentSearch(query: string): string[] {
  const clean = query.trim()
  if (clean.length === 0 || typeof window === 'undefined') {
    return loadRecentSearches()
  }
  const next = [clean, ...loadRecentSearches().filter(item => item !== clean)].slice(0, maxRecentSearches)
  try {
    window.localStorage.setItem(searchHistoryStorageKey, JSON.stringify(next))
  } catch {
    // Ignore storage quota errors in restricted frames
  }
  return next
}
