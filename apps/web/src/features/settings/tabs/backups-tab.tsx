import type { ZBackup } from '@liteuni/litekeep-shared/schemas/backups'
import type { JSX } from '@solidjs/web'
import { Database, Download, Plus, Trash2 } from '@lucide/solid'
import { For, Show, createEffect, createSignal } from 'solid-js'
import { backupsApi, createMutation, createQuery } from '@/api'
import {
  ActionButton,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatBytes, formatShortDate } from '@/lib/format'
import { useUserSettings } from '@/session'
import { SettingsRow, SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

/**
 * Automatic backup schedule settings and downloadable backup archive list
 */
export function BackupsTab(): JSX.Element {
  const { t } = useTranslation()
  const { settings, updateSettings } = useUserSettings()

  const backupsQuery = createQuery({
    key: ['backups'] as const,
    fetcher: async () => backupsApi.list(),
  })

  const [enabled, setEnabled] = createSignal(false)
  const [frequency, setFrequency] = createSignal<'daily' | 'weekly'>('daily')
  const [retentionDays, setRetentionDays] = createSignal(30)
  const [savingConfig, setSavingConfig] = createSignal(false)
  const [deleteTarget, setDeleteTarget] = createSignal<ZBackup | null>(null)

  createEffect(settings, current => {
    setEnabled(current.backupsEnabled)
    setFrequency(current.backupsFrequency)
    setRetentionDays(current.backupsRetentionDays)
  })

  const createMutationState = createMutation({
    mutationFn: async () => backupsApi.create(),
    invalidateKeys: [['backups']],
    onSuccess: () => showSuccessToast(t('settings.backups.toasts.backup_queued')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteMutation = createMutation({
    mutationFn: async (backupId: string) => backupsApi.remove(backupId),
    invalidateKeys: [['backups']],
    onSuccess: () => showSuccessToast(t('settings.backups.toasts.backup_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleCreateBackup = async (): Promise<void> => {
    await createMutationState.mutateAsync(undefined)
  }

  const handleConfirmDelete = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  async function handleSaveConfig(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (!Number.isFinite(retentionDays()) || retentionDays() < 1) {
      pushToast({ title: t('settings.backups.configuration.retention_period_error'), variant: 'error' })
      return
    }
    setSavingConfig(true)
    try {
      await updateSettings({
        backupsEnabled: enabled(),
        backupsFrequency: frequency(),
        backupsRetentionDays: retentionDays(),
      })
      pushToast({ title: t('settings.saved'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    } finally {
      setSavingConfig(false)
    }
  }

  const statusBadgeVariant = (status: ZBackup['status']): 'success' | 'danger' | 'secondary' => {
    if (status === 'success') return 'success'
    if (status === 'failure') return 'danger'
    return 'secondary'
  }

  return (
    <div class="space-y-6">
      <SettingsSection title={t('settings.backups.configuration.title')}>
        <form onSubmit={event => void handleSaveConfig(event)} class="space-y-4">
          <SettingsRow label={t('settings.backups.configuration.enable_automatic_backups')}>
            <Switch
              aria-label={t('settings.backups.configuration.enable_automatic_backups')}
              checked={enabled()}
              onChange={setEnabled}
            />
          </SettingsRow>

          <SettingsRow
            label={t('settings.backups.configuration.backup_frequency')}
            description={t('settings.backups.configuration.backup_frequency_description')}
          >
            <Select
              aria-label={t('settings.backups.configuration.backup_frequency')}
              value={frequency()}
              options={[
                { value: 'daily', label: t('settings.backups.configuration.frequency.daily') },
                { value: 'weekly', label: t('settings.backups.configuration.frequency.weekly') },
              ]}
              onChange={event => setFrequency(event.currentTarget.value as 'daily' | 'weekly')}
              class="min-w-40"
            />
          </SettingsRow>

          <SettingsRow
            label={t('settings.backups.configuration.retention_period')}
            description={t('settings.backups.configuration.retention_period_description')}
          >
            <Input
              aria-label={t('settings.backups.configuration.retention_period')}
              type="number"
              min={1}
              max={3650}
              value={retentionDays()}
              onInput={event => setRetentionDays(Number(event.currentTarget.value))}
              class="w-28"
            />
          </SettingsRow>

          <div class="flex justify-end border-t border-border pt-4">
            <Button type="submit" loading={savingConfig()}>
              {t('settings.backups.configuration.save_settings')}
            </Button>
          </div>
        </form>
      </SettingsSection>

      <SettingsSection
        title={t('settings.backups.list.title')}
        description={t('settings.backups.list.description')}
        actions={
          <ActionButton size="sm" onClick={handleCreateBackup}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('settings.backups.list.create_backup_now')}
          </ActionButton>
        }
      >
        <Show when={!backupsQuery.isLoading()} fallback={<Skeleton class="h-32 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(backupsQuery.data()?.backups.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Database class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.backups.list.no_backups_title')}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('settings.backups.list.table.created_at')}</TableHead>
                  <TableHead>{t('settings.backups.list.table.status')}</TableHead>
                  <TableHead>{t('settings.backups.list.table.bookmarks')}</TableHead>
                  <TableHead>{t('settings.backups.list.table.size')}</TableHead>
                  <TableHead class="text-end">{t('settings.backups.list.table.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={backupsQuery.data()?.backups ?? []}>
                  {backup => (
                    <TableRow>
                      <TableCell class="text-sm">{formatShortDate(backup.createdAt)}</TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(backup.status)}>
                          {backup.status === 'success'
                            ? t('settings.backups.list.status.success')
                            : backup.status === 'failure'
                              ? t('settings.backups.list.status.failed')
                              : t('settings.backups.list.status.pending')}
                        </Badge>
                      </TableCell>
                      <TableCell class="tabular-nums">{backup.bookmarkCount}</TableCell>
                      <TableCell class="tabular-nums text-xs text-text-muted">{formatBytes(backup.size)}</TableCell>
                      <TableCell class="text-end">
                        <div class="inline-flex items-center gap-1">
                          <Show when={backup.status === 'success'}>
                            <a
                              href={backupsApi.downloadUrl(backup.id)}
                              download
                              aria-label={t('settings.backups.list.actions.download_backup')}
                              class="inline-flex h-7 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-accent hover:bg-surface-hover"
                            >
                              <Download class="h-3.5 w-3.5" aria-hidden="true" />
                              {t('actions.download')}
                            </a>
                          </Show>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={t('settings.backups.list.actions.delete_backup')}
                            onClick={() => setDeleteTarget(backup)}
                            class="text-danger hover:text-danger"
                          >
                            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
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
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('settings.backups.dialogs.delete_backup_title')}
        description={t('settings.backups.dialogs.delete_backup_description')}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDelete}
      />
    </div>
  )
}
