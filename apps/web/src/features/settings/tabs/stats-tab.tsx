import type { JSX } from '@solidjs/web'
import { Archive, Bookmark, Folder, HardDrive, Highlighter, Star, Tags } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { createQuery, usersApi } from '@/api'
import { Alert, Badge, EmptyState, Skeleton, StatTile } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatBytes } from '@/lib/format'
import { SettingsSection } from '../components/settings-section'

/**
 * Account usage overview, bookmark type breakdown, top domains, and tag activity
 */
export function StatsTab(): JSX.Element {
  const { t } = useTranslation()

  const statsQuery = createQuery({
    key: ['users', 'me', 'stats'] as const,
    fetcher: async () => usersApi.stats(),
  })

  const storageQuery = createQuery({
    key: ['users', 'me', 'storage'] as const,
    fetcher: async () => usersApi.storage(),
  })

  return (
    <div class="space-y-6">
      <Show when={statsQuery.error()}>
        <Alert variant="danger">{t('settings.stats.failed_to_load')}</Alert>
      </Show>

      <Show
        when={!statsQuery.isLoading()}
        fallback={
          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <For each={[0, 1, 2, 3]}>{() => <Skeleton class="h-24 rounded-[var(--radius-lg)]" />}</For>
          </div>
        }
      >
        <Show
          when={statsQuery.data()}
          fallback={
            <EmptyState title={t('settings.stats.empty_title')} description={t('settings.stats.empty_description')} />
          }
        >
          {stats => (
            <>
              <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatTile
                  label={t('settings.stats.overview.total_bookmarks')}
                  value={stats().numBookmarks}
                  icon={<Bookmark class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.favorites')}
                  value={stats().numFavorites}
                  icon={<Star class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.archived')}
                  value={stats().numArchived}
                  icon={<Archive class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.storage_used')}
                  value={formatBytes(storageQuery.data()?.totalAssetSize ?? stats().totalAssetSize)}
                  icon={<HardDrive class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.tags')}
                  value={stats().numTags}
                  icon={<Tags class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.lists')}
                  value={stats().numLists}
                  icon={<Folder class="h-4 w-4" aria-hidden="true" />}
                />
                <StatTile
                  label={t('settings.stats.overview.highlights')}
                  value={stats().numHighlights}
                  icon={<Highlighter class="h-4 w-4" aria-hidden="true" />}
                />
              </div>

              <div class="grid gap-6 lg:grid-cols-2">
                <SettingsSection title={t('settings.stats.bookmark_types.title')}>
                  <div class="grid grid-cols-3 gap-3">
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">{t('settings.stats.bookmark_types.links')}</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarksByType.link}</p>
                    </div>
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">{t('settings.stats.bookmark_types.text_notes')}</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarksByType.text}</p>
                    </div>
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">{t('settings.stats.bookmark_types.assets')}</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarksByType.asset}</p>
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection title={t('settings.stats.top_domains.title')}>
                  <Show
                    when={stats().topDomains.length > 0}
                    fallback={<p class="text-sm text-text-muted">{t('settings.stats.top_domains.no_domains_found')}</p>}
                  >
                    <ul class="space-y-2">
                      <For each={stats().topDomains.slice(0, 8)}>
                        {item => (
                          <li class="flex items-center justify-between text-sm">
                            <span class="truncate text-text">{item.domain}</span>
                            <Badge variant="secondary">{item.count}</Badge>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </SettingsSection>

                <SettingsSection title={t('settings.stats.activity_patterns.title')}>
                  <div class="grid grid-cols-3 gap-3">
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">This week</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarkingActivity.thisWeek}</p>
                    </div>
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">This month</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarkingActivity.thisMonth}</p>
                    </div>
                    <div class="rounded-[var(--radius-md)] border border-border p-3">
                      <p class="text-xs text-text-muted">This year</p>
                      <p class="mt-1 text-lg font-semibold tabular-nums">{stats().bookmarkingActivity.thisYear}</p>
                    </div>
                  </div>
                </SettingsSection>

                <SettingsSection title={t('settings.stats.bookmark_sources.title')}>
                  <Show
                    when={stats().bookmarksBySource.length > 0}
                    fallback={<p class="text-sm text-text-muted">{t('settings.stats.bookmark_sources.empty')}</p>}
                  >
                    <ul class="space-y-2">
                      <For each={stats().bookmarksBySource}>
                        {entry => (
                          <li class="flex items-center justify-between text-sm">
                            <span class="capitalize text-text">{entry.source || 'unknown'}</span>
                            <Badge variant="secondary">{entry.count}</Badge>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </SettingsSection>
              </div>
            </>
          )}
        </Show>
      </Show>
    </div>
  )
}
