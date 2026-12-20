import type { JSX } from '@solidjs/web'
import { Bookmark, RefreshCw, Server, Users } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { adminApi, configApi, createQuery } from '@/api'
import { ActionButton, Badge, Skeleton, StatTile } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { SettingsSection } from '../../settings/components/settings-section'

interface ServiceStatus {
  configured: boolean
  connected: boolean
  pluginName?: string
  error?: string
}

const connectionSpecs = [
  { key: 'searchEngine', labelKey: 'admin.service_connections.search_engine' },
  { key: 'browser', labelKey: 'admin.service_connections.browser' },
  { key: 'queue', labelKey: 'admin.service_connections.queue_system' },
  { key: 'vectorStore', labelKey: 'admin.service_connections.vector_store' },
  { key: 'storage', labelKey: 'admin.service_connections.storage' },
  { key: 'ai', labelKey: 'admin.service_connections.ai' },
] as const

/**
 * Instance overview stats, server version, and connected infrastructure diagnostics
 */
export function OverviewTab(): JSX.Element {
  const { t } = useTranslation()

  const statsQuery = createQuery({
    key: ['admin', 'stats'] as const,
    fetcher: async () => adminApi.stats(),
  })

  const versionQuery = createQuery({
    key: ['version'] as const,
    fetcher: async () => configApi.version(),
  })

  const connectionsQuery = createQuery({
    key: ['admin', 'connections'] as const,
    fetcher: async () => adminApi.connections(),
  })

  const connectionMap = () => (connectionsQuery.data() ?? {}) as Record<string, ServiceStatus | undefined>

  const handleRefresh = async (): Promise<void> => {
    await connectionsQuery.refetch()
  }

  return (
    <div class="space-y-6">
      <div class="grid gap-4 sm:grid-cols-3">
        <StatTile
          label={t('admin.server_stats.total_users')}
          value={statsQuery.data()?.numUsers ?? '-'}
          icon={<Users class="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label={t('admin.server_stats.total_bookmarks')}
          value={statsQuery.data()?.numBookmarks ?? '-'}
          icon={<Bookmark class="h-4 w-4" aria-hidden="true" />}
        />
        <StatTile
          label={t('admin.server_stats.server_version')}
          value={versionQuery.data()?.version ?? '-'}
          icon={<Server class="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      <SettingsSection
        title={t('admin.service_connections.title')}
        description={t('admin.service_connections.description')}
        actions={
          <ActionButton variant="outline" size="sm" onClick={handleRefresh}>
            <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
            {t('actions.refresh')}
          </ActionButton>
        }
      >
        <Show when={!connectionsQuery.isLoading()} fallback={<Skeleton class="h-36 rounded-[var(--radius-lg)]" />}>
          <div class="grid gap-3 sm:grid-cols-2">
            <For each={connectionSpecs}>
              {spec => {
                const status = () => connectionMap()[spec.key]
                return (
                  <div class="space-y-1.5 rounded-[var(--radius-lg)] border border-border p-4">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-medium text-text">{t(spec.labelKey)}</span>
                      <Show
                        when={status()?.configured === true}
                        fallback={
                          <Badge variant="secondary">{t('admin.service_connections.status.not_configured')}</Badge>
                        }
                      >
                        <Badge variant={status()?.connected === true ? 'success' : 'danger'}>
                          {status()?.connected === true
                            ? t('admin.service_connections.status.connected')
                            : t('admin.service_connections.status.disconnected')}
                        </Badge>
                      </Show>
                    </div>
                    <Show when={status()?.pluginName}>
                      {plugin => <p class="text-xs text-text-muted">{plugin()}</p>}
                    </Show>
                    <Show when={status()?.error}>{err => <p class="text-xs text-danger">{err()}</p>}</Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </SettingsSection>
    </div>
  )
}
