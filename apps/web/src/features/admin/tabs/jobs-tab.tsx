import type { JSX } from '@solidjs/web'
import { RefreshCw } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { adminApi, createQuery } from '@/api'
import { ActionButton, Badge, Button, ConfirmDialog, Skeleton, pushToast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { SettingsSection, showErrorToast } from '../../settings/components/settings-section'

interface QueueSummary {
  queued: number
  pending?: number
  failed?: number
}

interface JobActionSpec {
  id: string
  labelKey: string
  endpoint: 'recrawl' | 'reindex' | 'inference' | 'embeddings' | 'reprocess-assets'
  body: Parameters<typeof adminApi.triggerJob>[1]
}

interface QueueCardSpec {
  titleKey: string
  descriptionKey: string
  statKey: string
  actions: JobActionSpec[]
}

const queueSpecs: QueueCardSpec[] = [
  {
    titleKey: 'admin.background_jobs.jobs.crawler.title',
    descriptionKey: 'admin.background_jobs.jobs.crawler.description',
    statKey: 'crawlStats',
    actions: [
      {
        id: 'recrawl-pending',
        labelKey: 'admin.background_jobs.actions.recrawl_pending_links_only',
        endpoint: 'recrawl',
        body: { crawlStatus: 'pending', runInference: false },
      },
      {
        id: 'recrawl-failed',
        labelKey: 'admin.background_jobs.actions.recrawl_failed_links_only',
        endpoint: 'recrawl',
        body: { crawlStatus: 'failure', runInference: false },
      },
      {
        id: 'recrawl-all',
        labelKey: 'admin.background_jobs.actions.recrawl_all_links',
        endpoint: 'recrawl',
        body: { crawlStatus: 'all', runInference: false },
      },
    ],
  },
  {
    titleKey: 'admin.background_jobs.jobs.inference.title',
    descriptionKey: 'admin.background_jobs.jobs.inference.description',
    statKey: 'inferenceStats',
    actions: [
      {
        id: 'tag-pending',
        labelKey: 'admin.background_jobs.actions.regenerate_ai_tags_for_pending_bookmarks_only',
        endpoint: 'inference',
        body: { type: 'tag', status: 'pending' },
      },
      {
        id: 'tag-failed',
        labelKey: 'admin.background_jobs.actions.regenerate_ai_tags_for_failed_bookmarks_only',
        endpoint: 'inference',
        body: { type: 'tag', status: 'failure' },
      },
      {
        id: 'tag-all',
        labelKey: 'admin.background_jobs.actions.regenerate_ai_tags_for_all_bookmarks',
        endpoint: 'inference',
        body: { type: 'tag', status: 'all' },
      },
      {
        id: 'sum-pending',
        labelKey: 'admin.background_jobs.actions.regenerate_ai_summaries_for_pending_bookmarks_only',
        endpoint: 'inference',
        body: { type: 'summarize', status: 'pending' },
      },
      {
        id: 'sum-failed',
        labelKey: 'admin.background_jobs.actions.regenerate_ai_summaries_for_failed_bookmarks_only',
        endpoint: 'inference',
        body: { type: 'summarize', status: 'failure' },
      },
    ],
  },
  {
    titleKey: 'admin.background_jobs.jobs.indexing.title',
    descriptionKey: 'admin.background_jobs.jobs.indexing.description',
    statKey: 'indexingStats',
    actions: [
      {
        id: 'reindex-all',
        labelKey: 'admin.background_jobs.actions.reindex_all_bookmarks',
        endpoint: 'reindex',
        body: {},
      },
    ],
  },
  {
    titleKey: 'admin.background_jobs.jobs.embeddings.title',
    descriptionKey: 'admin.background_jobs.jobs.embeddings.description',
    statKey: 'embeddingsStats',
    actions: [
      {
        id: 'embed-pending',
        labelKey: 'admin.background_jobs.actions.regenerate_embeddings_for_pending_bookmarks_only',
        endpoint: 'embeddings',
        body: { status: 'pending' },
      },
      {
        id: 'embed-failed',
        labelKey: 'admin.background_jobs.actions.regenerate_embeddings_for_failed_bookmarks_only',
        endpoint: 'embeddings',
        body: { status: 'failure' },
      },
      {
        id: 'embed-all',
        labelKey: 'admin.background_jobs.actions.regenerate_embeddings_for_all_bookmarks',
        endpoint: 'embeddings',
        body: { status: 'all' },
      },
    ],
  },
  {
    titleKey: 'admin.background_jobs.jobs.asset_preprocessing.title',
    descriptionKey: 'admin.background_jobs.jobs.asset_preprocessing.description',
    statKey: 'assetPreprocessingStats',
    actions: [
      {
        id: 'reprocess-assets',
        labelKey: 'admin.background_jobs.actions.reprocess_assets_fix_mode',
        endpoint: 'reprocess-assets',
        body: {},
      },
    ],
  },
  {
    titleKey: 'admin.background_jobs.jobs.admin_maintenance.title',
    descriptionKey: 'admin.background_jobs.jobs.admin_maintenance.description',
    statKey: 'adminMaintenanceStats',
    actions: [],
  },
  {
    titleKey: 'admin.background_jobs.jobs.video.title',
    descriptionKey: 'admin.background_jobs.jobs.video.description',
    statKey: 'videoStats',
    actions: [],
  },
  {
    titleKey: 'admin.background_jobs.jobs.webhook.title',
    descriptionKey: 'admin.background_jobs.jobs.webhook.description',
    statKey: 'webhookStats',
    actions: [],
  },
  {
    titleKey: 'admin.background_jobs.jobs.feed.title',
    descriptionKey: 'admin.background_jobs.jobs.feed.description',
    statKey: 'feedStats',
    actions: [],
  },
]

/**
 * Background queue monitor and confirmed batch requeue triggers
 */
export function JobsTab(): JSX.Element {
  const { t } = useTranslation()
  const [confirmAction, setConfirmAction] = createSignal<JobActionSpec | null>(null)

  const jobsQuery = createQuery({
    key: ['admin', 'jobs-stats'] as const,
    fetcher: async () => adminApi.jobsStats(),
  })

  const statsRecord = () => (jobsQuery.data() ?? {}) as Record<string, QueueSummary | undefined>

  async function runTrigger(action: JobActionSpec): Promise<void> {
    try {
      await adminApi.triggerJob(action.endpoint, action.body)
      await jobsQuery.refetch()
      pushToast({ title: t(action.labelKey), variant: 'success' })
    } catch (error) {
      showErrorToast(t('common.something_went_wrong'), error)
    }
  }

  const handleRefreshJobs = async (): Promise<void> => {
    await jobsQuery.refetch()
  }

  const handleConfirmTrigger = async (): Promise<void> => {
    const action = confirmAction()
    if (action) {
      await runTrigger(action)
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('admin.background_jobs.background_jobs')}
        description={t('admin.background_jobs.monitor_and_manage')}
        actions={
          <ActionButton variant="outline" size="sm" onClick={handleRefreshJobs}>
            <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
            {t('actions.refresh')}
          </ActionButton>
        }
      >
        <Show when={!jobsQuery.isLoading()} fallback={<Skeleton class="h-48 rounded-[var(--radius-lg)]" />}>
          <div class="grid gap-4 lg:grid-cols-2">
            <For each={queueSpecs}>
              {spec => {
                const counts = () => statsRecord()[spec.statKey]
                return (
                  <div class="flex flex-col justify-between gap-4 rounded-[var(--radius-lg)] border border-border p-4">
                    <div class="space-y-2">
                      <div class="flex items-start justify-between gap-2">
                        <div>
                          <p class="font-medium text-text">{t(spec.titleKey)}</p>
                          <p class="text-xs text-text-muted">{t(spec.descriptionKey)}</p>
                        </div>
                        <Badge variant="secondary" class="tabular-nums">
                          {t('admin.background_jobs.status.queued.title')}: {counts()?.queued ?? 0}
                        </Badge>
                      </div>

                      <Show when={counts()?.pending !== undefined || counts()?.failed !== undefined}>
                        <div class="flex flex-wrap gap-2 text-xs">
                          <Show when={counts()?.pending !== undefined}>
                            <Badge variant="outline">
                              {t('admin.background_jobs.status.unprocessed.title')}: {counts()?.pending}
                            </Badge>
                          </Show>
                          <Show when={counts()?.failed !== undefined}>
                            <Badge variant={(counts()?.failed ?? 0) > 0 ? 'danger' : 'outline'}>
                              {t('admin.background_jobs.status.failed.title')}: {counts()?.failed}
                            </Badge>
                          </Show>
                        </div>
                      </Show>
                    </div>

                    <Show when={spec.actions.length > 0}>
                      <div class="flex flex-wrap gap-2 border-t border-border pt-3">
                        <For each={spec.actions}>
                          {action => (
                            <Button variant="outline" size="xs" onClick={() => setConfirmAction(action)}>
                              {t(action.labelKey)}
                            </Button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </SettingsSection>

      <ConfirmDialog
        open={confirmAction() !== null}
        onOpenChange={open => !open && setConfirmAction(null)}
        title={t('admin.background_jobs.confirm_action')}
        description={t('admin.background_jobs.confirm_action_description', {
          action: confirmAction() !== null ? t(confirmAction()!.labelKey) : '',
        })}
        confirmLabel={t('actions.confirm')}
        onConfirm={handleConfirmTrigger}
      />
    </div>
  )
}
