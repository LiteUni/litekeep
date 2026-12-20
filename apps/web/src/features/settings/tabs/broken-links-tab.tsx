import type { BrokenLinkItem } from '@/api'
import type { JSX } from '@solidjs/web'
import { Link2Off, RefreshCw, Trash2 } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { bookmarksApi, createMutation, createQuery } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  TabList,
  TabTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { SettingsSection, showErrorToast } from '../components/settings-section'

type BrokenCategory = 'all' | 'blocked' | 'missing' | 'errors'
type BrokenSort = 'recent' | 'oldest' | 'domain'

function classifyIssue(item: BrokenLinkItem): Exclude<BrokenCategory, 'all'> {
  if (item.statusCode === 403 || item.statusCode === 429) {
    return 'blocked'
  }
  if (item.statusCode === 404 || item.statusCode === 410) {
    return 'missing'
  }
  return 'errors'
}

/**
 * Broken link inspector supporting category filtering, search, recrawl retry, and bulk deletion
 */
export function BrokenLinksTab(): JSX.Element {
  const { t } = useTranslation()

  const brokenQuery = createQuery({
    key: ['bookmarks', 'broken-links'] as const,
    fetcher: async () => bookmarksApi.brokenLinks(),
  })

  const [category, setCategory] = createSignal<BrokenCategory>('all')
  const [search, setSearch] = createSignal('')
  const [sort, setSort] = createSignal<BrokenSort>('recent')
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set())
  const [confirmDeleteOpen, setConfirmDeleteOpen] = createSignal(false)

  const bulkDeleteMutation = createMutation({
    mutationFn: async (ids: string[]) => bookmarksApi.bulkDelete(ids),
    invalidateKeys: [['bookmarks', 'broken-links']],
    onSuccess: res => {
      setSelectedIds(new Set<string>())
      pushToast({
        title: t('settings.broken_links.deleted_count', { count: res.deletedCount }),
        variant: 'success',
      })
    },
    onError: error =>
      showErrorToast(
        t('settings.broken_links.action_failed', { count: selectedIds().size, total: selectedIds().size }),
        error,
      ),
  })

  const visibleItems = createMemo(() => {
    const query = search().trim().toLowerCase()
    const items = (brokenQuery.data()?.bookmarks ?? []).filter(item => {
      if (category() !== 'all' && classifyIssue(item) !== category()) {
        return false
      }
      if (query.length === 0) return true
      const title = (item.title ?? '').toLowerCase()
      const url = (item.url ?? '').toLowerCase()
      return title.includes(query) || url.includes(query)
    })

    const currentSort = sort()
    const sorted = [...items]
    sorted.sort((a, b) => {
      if (currentSort === 'domain') {
        return (a.url ?? '').localeCompare(b.url ?? '')
      }
      const timeA = new Date(a.crawledAt ?? a.createdAt).getTime()
      const timeB = new Date(b.crawledAt ?? b.createdAt).getTime()
      return currentSort === 'oldest' ? timeA - timeB : timeB - timeA
    })
    return sorted
  })

  function toggleRow(id: string, checked: boolean): void {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function retryIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return
    const results = await Promise.allSettled(ids.map(async id => bookmarksApi.recrawl(id)))
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    const succeededCount = ids.length - failures.length
    if (succeededCount > 0) {
      await brokenQuery.refetch()
      pushToast({
        title: t('settings.broken_links.queued_count', { count: succeededCount }),
        variant: 'success',
      })
    }
    if (failures.length > 0) {
      showErrorToast(
        t('settings.broken_links.action_failed', { count: failures.length, total: ids.length }),
        failures[0].reason,
      )
    }
  }

  const makeRetrySingleHandler =
    (bookmarkId: string): (() => Promise<void>) =>
    async () =>
      retryIds([bookmarkId])

  const handleRetrySelected = async (): Promise<void> => retryIds(Array.from(selectedIds()))
  const handleConfirmDeleteSelected = async (): Promise<void> => {
    await bulkDeleteMutation.mutateAsync(Array.from(selectedIds()))
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.broken_links.broken_links')}
        description={t('settings.broken_links.description')}
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={category()} onValueChange={val => setCategory(val as BrokenCategory)} class="w-auto">
            <TabList>
              <TabTrigger value="all">{t('settings.broken_links.category_all')}</TabTrigger>
              <TabTrigger value="blocked">{t('settings.broken_links.category_blocked')}</TabTrigger>
              <TabTrigger value="missing">{t('settings.broken_links.category_missing')}</TabTrigger>
              <TabTrigger value="errors">{t('settings.broken_links.category_errors')}</TabTrigger>
            </TabList>
          </Tabs>

          <div class="flex flex-wrap items-center gap-2">
            <Input
              aria-label={t('settings.broken_links.search')}
              placeholder={t('settings.broken_links.search')}
              value={search()}
              onInput={event => setSearch(event.currentTarget.value)}
              class="w-48"
            />
            <Select
              aria-label={t('settings.maintenance.sort')}
              value={sort()}
              options={[
                { value: 'recent', label: t('settings.broken_links.sort_recent') },
                { value: 'oldest', label: t('settings.broken_links.sort_oldest') },
                { value: 'domain', label: t('settings.broken_links.sort_domain') },
              ]}
              onChange={event => setSort(event.currentTarget.value as BrokenSort)}
              class="min-w-36"
            />
          </div>
        </div>

        <Show when={selectedIds().size > 0}>
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-border bg-surface-muted/60 px-3 py-2">
            <span class="text-xs font-medium text-text">
              {t('settings.maintenance.selected', { count: selectedIds().size })}
            </span>
            <div class="flex items-center gap-2">
              <ActionButton variant="outline" size="xs" onClick={handleRetrySelected}>
                <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.broken_links.retry_selected')}
              </ActionButton>
              <Button variant="danger" size="xs" onClick={() => setConfirmDeleteOpen(true)}>
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.maintenance.delete_selected')}
              </Button>
            </div>
          </div>
        </Show>

        <Show when={!brokenQuery.isLoading()} fallback={<Skeleton class="h-36 rounded-[var(--radius-lg)]" />}>
          <Show
            when={visibleItems().length > 0}
            fallback={
              <EmptyState
                icon={<Link2Off class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.broken_links.empty')}
                description={t('settings.broken_links.empty_description')}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead class="w-10">
                    <Checkbox
                      aria-label={t('settings.broken_links.select_visible')}
                      checked={visibleItems().length > 0 && visibleItems().every(item => selectedIds().has(item.id))}
                      onChange={checked => {
                        setSelectedIds(checked ? new Set(visibleItems().map(item => item.id)) : new Set<string>())
                      }}
                    />
                  </TableHead>
                  <TableHead>{t('settings.broken_links.bookmark')}</TableHead>
                  <TableHead>{t('settings.broken_links.issue')}</TableHead>
                  <TableHead>{t('settings.broken_links.last_crawled_at')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={visibleItems()}>
                  {item => (
                    <TableRow>
                      <TableCell>
                        <Checkbox
                          aria-label={t('settings.maintenance.select_item', {
                            name: item.title ?? item.url ?? item.id,
                          })}
                          checked={selectedIds().has(item.id)}
                          onChange={checked => toggleRow(item.id, checked)}
                        />
                      </TableCell>
                      <TableCell class="max-w-sm">
                        <a
                          href={`/dashboard/preview/${item.id}`}
                          class="block truncate font-medium text-text hover:text-accent hover:underline"
                        >
                          {item.title ?? item.url ?? item.id}
                        </a>
                        <Show when={item.url}>{u => <p class="truncate text-xs text-text-muted">{u()}</p>}</Show>
                      </TableCell>
                      <TableCell>
                        <Badge variant={classifyIssue(item) === 'blocked' ? 'warning' : 'danger'}>
                          {item.statusCode !== null
                            ? `HTTP ${item.statusCode}`
                            : t('settings.broken_links.issue_failed')}
                        </Badge>
                      </TableCell>
                      <TableCell class="text-xs text-text-muted">
                        {item.crawledAt !== null
                          ? formatShortDate(item.crawledAt)
                          : t('settings.broken_links.never_crawled')}
                      </TableCell>
                      <TableCell class="text-end">
                        <ActionButton variant="ghost" size="xs" onClick={makeRetrySingleHandler(item.id)}>
                          <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
                          {t('actions.retry')}
                        </ActionButton>
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>
          </Show>
        </Show>
      </SettingsSection>

      <ConfirmDialog
        open={confirmDeleteOpen()}
        onOpenChange={setConfirmDeleteOpen}
        title={t('settings.broken_links.delete_title', { count: selectedIds().size })}
        description={t('settings.broken_links.delete_description')}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteSelected}
      />
    </div>
  )
}
