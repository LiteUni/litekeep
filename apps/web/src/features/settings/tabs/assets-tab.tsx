import type { JSX } from '@solidjs/web'
import { HardDrive, Trash2 } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { assetsApi, createInfiniteQuery, createMutation, createQuery, usersApi } from '@/api'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatBytes } from '@/lib/format'
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

/**
 * Storage quota overview and paginated uploaded/crawled asset manager
 */
export function AssetsTab(): JSX.Element {
  const { t } = useTranslation()
  const [sortBy, setSortBy] = createSignal<'size' | 'newest'>('size')
  const [deleteTargetId, setDeleteTargetId] = createSignal<string | null>(null)

  const storageQuery = createQuery({
    key: ['users', 'me', 'storage'] as const,
    fetcher: async () => usersApi.storage(),
  })

  const assetsQuery = createInfiniteQuery({
    key: () => ['assets', sortBy()] as const,
    fetcher: async cursor => assetsApi.list({ sortBy: sortBy(), cursor: cursor ?? undefined, limit: 25 }),
    getNextCursor: page => page.nextCursor,
  })

  const deleteMutation = createMutation({
    mutationFn: async (assetId: string) => assetsApi.remove(assetId),
    invalidateKeys: [['assets'], ['users', 'me', 'storage']],
    onSuccess: () => showSuccessToast(t('settings.manage_assets.asset_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const confirmDeleteAsset = async (): Promise<void> => {
    const id = deleteTargetId()
    if (id !== null) {
      await deleteMutation.mutateAsync(id)
    }
  }

  const allAssets = () => assetsQuery.pages().flatMap(page => page.assets)
  const firstPage = () => assetsQuery.pages().at(0)

  const quotaPercent = () => {
    const data = storageQuery.data()
    if (!data || data.storageQuota === null || data.storageQuota <= 0) {
      return null
    }
    return Math.min(100, Math.round((data.totalAssetSize / data.storageQuota) * 100))
  }

  return (
    <div class="space-y-6">
      <Show when={storageQuery.data()}>
        {storage => (
          <SettingsSection title={t('common.storage')}>
            <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span class="font-medium text-text">
                {formatBytes(storage().totalAssetSize)}
                <Show when={storage().storageQuota !== null}> / {formatBytes(storage().storageQuota!)}</Show>
              </span>
              <span class="text-xs text-text-muted">
                {t('settings.manage_assets.total', {
                  count: storage().totalAssets,
                  size: formatBytes(storage().totalAssetSize),
                })}
              </span>
            </div>
            <Show when={quotaPercent() !== null}>
              <div class="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                <div class="h-full rounded-full bg-accent transition-all" style={{ width: `${quotaPercent()}%` }} />
              </div>
            </Show>
          </SettingsSection>
        )}
      </Show>

      <SettingsSection
        title={t('settings.manage_assets.manage_assets')}
        description={t('settings.manage_assets.page_description')}
        actions={
          <Select
            aria-label={t('settings.manage_assets.sort_label')}
            value={sortBy()}
            options={[
              { value: 'size', label: t('settings.manage_assets.sort_size') },
              { value: 'newest', label: t('settings.manage_assets.sort_newest') },
            ]}
            onChange={event => setSortBy(event.currentTarget.value as 'size' | 'newest')}
            class="min-w-40"
          />
        }
      >
        <Show when={!assetsQuery.isLoading()} fallback={<Skeleton class="h-40 rounded-[var(--radius-lg)]" />}>
          <Show
            when={allAssets().length > 0}
            fallback={
              <EmptyState
                icon={<HardDrive class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.manage_assets.no_assets')}
                description={t('settings.manage_assets.no_assets_description')}
              />
            }
          >
            <Show when={firstPage()}>
              {meta => (
                <p class="text-xs text-text-muted">
                  {t('settings.manage_assets.total', {
                    count: meta().totalCount,
                    size: formatBytes(meta().totalSize),
                  })}
                </p>
              )}
            </Show>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('settings.manage_assets.asset_link')}</TableHead>
                  <TableHead>{t('settings.manage_assets.asset_type')}</TableHead>
                  <TableHead>{t('common.size')}</TableHead>
                  <TableHead>{t('settings.manage_assets.bookmark_link')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={allAssets()}>
                  {asset => (
                    <TableRow>
                      <TableCell>
                        <a
                          href={assetsApi.contentUrl(asset.id)}
                          target="_blank"
                          rel="noreferrer"
                          class="font-medium text-accent hover:underline"
                        >
                          {asset.fileName ?? asset.id}
                        </a>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{asset.contentType}</Badge>
                      </TableCell>
                      <TableCell class="tabular-nums text-xs text-text-muted">{formatBytes(asset.size)}</TableCell>
                      <TableCell class="text-xs">
                        <Show
                          when={asset.bookmarkId !== null}
                          fallback={<span class="text-text-subtle">{t('settings.manage_assets.no_bookmark')}</span>}
                        >
                          <a href={`/dashboard/preview/${asset.bookmarkId}`} class="text-accent hover:underline">
                            {t('settings.manage_assets.view_bookmark')}
                          </a>
                        </Show>
                      </TableCell>
                      <TableCell class="text-end">
                        <Button
                          variant="ghost"
                          size="xs"
                          aria-label={t('settings.manage_assets.delete_asset')}
                          onClick={() => setDeleteTargetId(asset.id)}
                          class="text-danger hover:text-danger"
                        >
                          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>

            <Show when={assetsQuery.hasNextPage()}>
              <div class="flex justify-center pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  loading={assetsQuery.isFetchingNextPage()}
                  onClick={() => void assetsQuery.fetchNextPage()}
                >
                  {t('actions.load_more')}
                </Button>
              </div>
            </Show>
          </Show>
        </Show>
      </SettingsSection>

      <ConfirmDialog
        open={deleteTargetId() !== null}
        onOpenChange={open => !open && setDeleteTargetId(null)}
        title={t('settings.manage_assets.delete_asset_title')}
        description={t('settings.manage_assets.delete_asset_confirmation')}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={confirmDeleteAsset}
      />
    </div>
  )
}
