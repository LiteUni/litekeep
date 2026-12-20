import type { TagSummary } from '@/api'
import type { JSX } from '@solidjs/web'
import { CheckCheck, GitMerge, Sparkles, Trash2 } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { createQuery, invalidateQueries, tagsApi } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  Skeleton,
  toast,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'

interface DuplicateGroup {
  id: string
  tags: TagSummary[]
}

function normalizeForComparison(name: string): string {
  return name.toLowerCase().replace(/[\s_-]+/g, '')
}

function levenshtein(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  const rows = a.length + 1
  const cols = b.length + 1
  const dp = Array.from<number>({ length: rows * cols }).fill(0)
  for (let i = 0; i < rows; i += 1) {
    dp[i * cols] = i
  }
  for (let j = 0; j < cols; j += 1) {
    dp[j] = j
  }
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i * cols + j] = Math.min(
        dp[(i - 1) * cols + j] + 1,
        dp[i * cols + (j - 1)] + 1,
        dp[(i - 1) * cols + (j - 1)] + cost,
      )
    }
  }
  return dp[a.length * cols + b.length]
}

function areSimilarTagNames(left: string, right: string): boolean {
  if (left.length === 0 || right.length === 0) {
    return false
  }
  return left === right || (left.length >= 4 && right.length >= 4 && levenshtein(left, right) <= 1)
}

function buildSimilarityClusters(tags: TagSummary[]): Map<number, TagSummary[]> {
  const n = tags.length
  const parent = Array.from({ length: n }, (_, idx) => idx)
  const normNames = tags.map(tag => normalizeForComparison(tag.name))

  function findRoot(x: number): number {
    let curr = x
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]]
      curr = parent[curr]
    }
    return curr
  }

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (areSimilarTagNames(normNames[i], normNames[j])) {
        const ra = findRoot(i)
        const rb = findRoot(j)
        if (ra !== rb) {
          parent[rb] = ra
        }
      }
    }
  }

  const clusters = new Map<number, TagSummary[]>()
  for (let i = 0; i < n; i += 1) {
    const root = findRoot(i)
    const bucket = clusters.get(root)
    if (bucket) {
      bucket.push(tags[i])
    } else {
      clusters.set(root, [tags[i]])
    }
  }
  return clusters
}

function findDuplicateTagGroups(tags: TagSummary[]): DuplicateGroup[] {
  const clusters = buildSimilarityClusters(tags)
  const groups: DuplicateGroup[] = []
  for (const groupTags of clusters.values()) {
    if (groupTags.length > 1) {
      const sorted = [...groupTags].sort(
        (a, b) => (b.numBookmarks ?? 0) - (a.numBookmarks ?? 0) || a.name.localeCompare(b.name),
      )
      groups.push({
        id: sorted
          .map(item => item.id)
          .sort()
          .join(':'),
        tags: sorted,
      })
    }
  }
  return groups
}

export function CleanupsPage(): JSX.Element {
  const { t } = useTranslation()
  const [keptMap, setKeptMap] = createSignal<Record<string, string>>({})
  const [ignoredGroups, setIgnoredGroups] = createSignal<Set<string>>(new Set())
  const [showAll, setShowAll] = createSignal(false)
  const [confirmUnusedOpen, setConfirmUnusedOpen] = createSignal(false)

  const tagsQuery = createQuery({
    key: ['tags', 'cleanups'] as const,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const allTags = () => tagsQuery.data()?.tags ?? []
  const unusedCount = createMemo(() => allTags().filter(tag => (tag.numBookmarks ?? 0) === 0).length)

  const groups = createMemo(() => findDuplicateTagGroups(allTags()).filter(group => !ignoredGroups().has(group.id)))

  const visibleGroups = createMemo(() => (showAll() ? groups() : groups().slice(0, 10)))

  function getKeptTagId(group: DuplicateGroup): string {
    return keptMap()[group.id] ?? group.tags[0].id
  }

  async function mergeGroup(group: DuplicateGroup): Promise<void> {
    const intoTagId = getKeptTagId(group)
    const fromTagIds = group.tags.filter(item => item.id !== intoTagId).map(item => item.id)
    if (fromTagIds.length === 0) {
      return
    }
    try {
      await tagsApi.merge(intoTagId, fromTagIds)
      toast.success(t('cleanups.duplicate_tags.merged'))
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function applyAllSuggestions(): Promise<void> {
    const pending = groups()
    if (pending.length === 0) {
      return
    }
    try {
      for (const group of pending) {
        const intoTagId = getKeptTagId(group)
        const fromTagIds = group.tags.filter(item => item.id !== intoTagId).map(item => item.id)
        if (fromTagIds.length > 0) {
          await tagsApi.merge(intoTagId, fromTagIds)
        }
      }
      toast.success(t('cleanups.duplicate_tags.all_applied'))
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function deleteUnusedTags(): Promise<void> {
    try {
      await tagsApi.deleteUnused()
      toast.success(t('tags.delete_all_unused_tags'))
      invalidateQueries(['tags'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  function makeMergeHandler(group: DuplicateGroup): () => Promise<void> {
    return async () => mergeGroup(group)
  }

  return (
    <div class="space-y-6">
      <PageHeader
        title={t('cleanups.cleanups')}
        description={t('cleanups.description')}
        icon={<Sparkles class="h-4 w-4" aria-hidden="true" />}
        actions={
          <Show when={unusedCount() > 0}>
            <Button size="sm" variant="outline" onClick={() => setConfirmUnusedOpen(true)}>
              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {t('tags.delete_all_unused_tags')} ({unusedCount()})
              </span>
            </Button>
          </Show>
        }
      />

      <Show
        when={!tagsQuery.isLoading()}
        fallback={
          <div class="space-y-3">
            <Skeleton class="h-28 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-28 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={groups().length > 0}
          fallback={
            <EmptyState
              icon={<CheckCheck class="h-5 w-5" aria-hidden="true" />}
              title={t('cleanups.duplicate_tags.empty_title')}
              description={t('cleanups.duplicate_tags.empty_description')}
            />
          }
        >
          <Card>
            <CardHeader class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="space-y-1">
                <CardTitle>{t('cleanups.duplicate_tags.title')}</CardTitle>
                <CardDescription>
                  {t('cleanups.duplicate_tags.suggestion_count', { count: groups().length })}{' '}
                  {t('cleanups.duplicate_tags.instructions')}
                </CardDescription>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <Show when={groups().length > 10}>
                  <Button size="sm" variant="ghost" onClick={() => setShowAll(prev => !prev)}>
                    {showAll() ? t('cleanups.duplicate_tags.hide_all') : t('cleanups.duplicate_tags.show_all')}
                  </Button>
                </Show>
                <ActionButton size="sm" variant="primary" onClick={applyAllSuggestions}>
                  <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('actions.apply_all')}</span>
                </ActionButton>
              </div>
            </CardHeader>

            <CardContent class="space-y-3">
              <For each={visibleGroups()}>
                {group => {
                  const keptId = () => getKeptTagId(group)
                  const keptTag = () => group.tags.find(item => item.id === keptId()) ?? group.tags[0]

                  return (
                    <div class="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-surface-muted/40 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <div class="flex flex-wrap gap-2">
                        <For each={group.tags}>
                          {tag => (
                            <button
                              type="button"
                              aria-pressed={keptId() === tag.id ? 'true' : 'false'}
                              onClick={() => setKeptMap(prev => ({ ...prev, [group.id]: tag.id }))}
                              class={cn(
                                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                                keptId() === tag.id
                                  ? 'border-accent bg-accent-soft text-accent'
                                  : 'border-border bg-surface text-text-muted hover:text-text',
                              )}
                            >
                              <span>#{tag.name}</span>
                              <Badge variant="secondary" class="px-1.5 py-0 text-[10px]">
                                {tag.numBookmarks ?? 0}
                              </Badge>
                            </button>
                          )}
                        </For>
                      </div>

                      <div class="flex shrink-0 items-center gap-2">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setIgnoredGroups(prev => {
                              const next = new Set(prev)
                              next.add(group.id)
                              return next
                            })
                          }
                        >
                          {t('actions.ignore')}
                        </Button>
                        <ActionButton size="xs" variant="outline" onClick={makeMergeHandler(group)}>
                          <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('cleanups.duplicate_tags.keep', { tag: `#${keptTag().name}` })}</span>
                        </ActionButton>
                      </div>
                    </div>
                  )
                }}
              </For>
            </CardContent>
          </Card>
        </Show>
      </Show>

      <ConfirmDialog
        open={confirmUnusedOpen()}
        onOpenChange={setConfirmUnusedOpen}
        destructive
        title={t('tags.delete_all_unused_tags')}
        description={t('tags.unused_tags_info')}
        confirmLabel={t('actions.delete')}
        onConfirm={deleteUnusedTags}
      />
    </div>
  )
}
