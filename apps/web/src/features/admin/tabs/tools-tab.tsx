import type { JSX } from '@solidjs/web'
import { Bug, Search, Wrench } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import * as z from 'zod/mini'
import { adminApi } from '@/api'
import { ActionButton, Alert, Badge, Button, ConfirmDialog, Input, pushToast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { SettingsSection, getActionErrorMessage, showErrorToast } from '../../settings/components/settings-section'

const bookmarkDebugPayloadSchema = z.looseObject({
  id: z.string(),
  type: z.string(),
  source: z.nullish(z.string()),
  createdAt: z.string(),
  modifiedAt: z.nullish(z.string()),
  title: z.nullish(z.string()),
  summary: z.nullish(z.string()),
  taggingStatus: z.nullish(z.string()),
  summarizationStatus: z.nullish(z.string()),
  embeddingStatus: z.nullish(z.string()),
  userId: z.string(),
  linkInfo: z.nullish(
    z.looseObject({
      url: z.optional(z.string()),
      crawlStatus: z.nullish(z.string()),
      crawlStatusCode: z.nullish(z.number()),
      crawledAt: z.nullish(z.string()),
    }),
  ),
  textInfo: z.nullish(z.looseObject({ sourceUrl: z.nullish(z.string()) })),
  assetInfo: z.nullish(
    z.looseObject({
      assetType: z.nullish(z.string()),
      fileName: z.nullish(z.string()),
      sourceUrl: z.nullish(z.string()),
    }),
  ),
  tags: z.optional(z.array(z.looseObject({ id: z.string(), name: z.string() }))),
})

type BookmarkDebugPayload = z.infer<typeof bookmarkDebugPayloadSchema>

const bookmarkDebugActions = [
  { key: 'recrawl', labelKey: 'admin.admin_tools.recrawl', toastKey: 'admin.admin_tools.recrawl_queued' },
  { key: 'reindex', labelKey: 'admin.admin_tools.reindex', toastKey: 'admin.admin_tools.reindex_queued' },
  {
    key: 'regenerate-embedding',
    labelKey: 'admin.admin_tools.regenerate_embedding',
    toastKey: 'admin.admin_tools.regenerate_embedding_queued',
  },
  { key: 'retag', labelKey: 'admin.admin_tools.retag', toastKey: 'admin.admin_tools.retag_queued' },
  {
    key: 'resummarize',
    labelKey: 'admin.admin_tools.resummarize',
    toastKey: 'admin.admin_tools.resummarize_queued',
  },
] as const

/**
 * Admin maintenance triggers and single-bookmark diagnostic debugger
 */
export function ToolsTab(): JSX.Element {
  const { t } = useTranslation()

  const [bookmarkIdInput, setBookmarkIdInput] = createSignal('')
  const [searching, setSearching] = createSignal(false)
  const [lookupError, setLookupError] = createSignal<string | null>(null)
  const [debugInfo, setDebugInfo] = createSignal<BookmarkDebugPayload | null>(null)
  const [pendingMaintenance, setPendingMaintenance] = createSignal<{
    label: string
    payload: Record<string, unknown>
  } | null>(null)

  async function handleLookup(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const id = bookmarkIdInput().trim()
    if (id.length === 0) return

    setSearching(true)
    setLookupError(null)
    try {
      const data = await adminApi.bookmarkDebug(id)
      setDebugInfo(bookmarkDebugPayloadSchema.parse(data))
    } catch (error) {
      setDebugInfo(null)
      setLookupError(getActionErrorMessage(error, t('admin.admin_tools.fetch_error')))
    } finally {
      setSearching(false)
    }
  }

  const handleTriggerBookmarkAction = async (
    bookmarkId: string,
    action: (typeof bookmarkDebugActions)[number],
  ): Promise<void> => {
    try {
      await adminApi.triggerBookmarkAction(bookmarkId, action.key)
      pushToast({ title: t(action.toastKey), variant: 'success' })
    } catch (error) {
      showErrorToast(t('admin.admin_tools.action_failed'), error)
    }
  }

  const makeTriggerActionHandler =
    (bookmarkId: string, action: (typeof bookmarkDebugActions)[number]): (() => Promise<void>) =>
    async () =>
      handleTriggerBookmarkAction(bookmarkId, action)

  const handleConfirmMaintenance = async (): Promise<void> => {
    const item = pendingMaintenance()
    if (item) {
      await adminApi.maintenance(item.payload)
      pushToast({ title: `${item.label} queued`, variant: 'success' })
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('admin.background_jobs.jobs.admin_maintenance.title')}
        description={t('admin.background_jobs.jobs.admin_maintenance.description')}
      >
        <div class="flex flex-wrap gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setPendingMaintenance({
                label: t('admin.background_jobs.actions.clean_assets'),
                payload: {
                  type: 'tidy_assets',
                  args: { cleanDanglingAssets: true, syncAssetMetadata: true },
                },
              })
            }
          >
            <Wrench class="h-4 w-4" aria-hidden="true" />
            {t('admin.background_jobs.actions.clean_assets')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setPendingMaintenance({
                label: t('admin.background_jobs.actions.migrate_large_link_html_content'),
                payload: { type: 'migrate_large_link_html' },
              })
            }
          >
            <Wrench class="h-4 w-4" aria-hidden="true" />
            {t('admin.background_jobs.actions.migrate_large_link_html_content')}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title={t('admin.admin_tools.bookmark_debugger')}>
        <form onSubmit={event => void handleLookup(event)} class="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Input
            label={t('admin.admin_tools.bookmark_id')}
            placeholder={t('admin.admin_tools.bookmark_id_placeholder')}
            value={bookmarkIdInput()}
            onInput={event => setBookmarkIdInput(event.currentTarget.value)}
            containerClass="flex-1"
            required
          />
          <Button type="submit" loading={searching()}>
            <Search class="h-4 w-4" aria-hidden="true" />
            {t('admin.admin_tools.lookup')}
          </Button>
        </form>

        <Show when={lookupError()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>

        <Show when={debugInfo()}>
          {info => (
            <div class="space-y-4 rounded-[var(--radius-lg)] border border-border p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <Bug class="h-4 w-4 text-accent" aria-hidden="true" />
                  <h4 class="font-semibold text-text">{info().title ?? info().id}</h4>
                  <Badge variant="outline">{info().type}</Badge>
                </div>
                <a href={`/dashboard/preview/${info().id}`} class="text-xs font-medium text-accent hover:underline">
                  {t('admin.admin_tools.view')}
                </a>
              </div>

              <div class="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <span class="text-text-muted">{t('admin.admin_tools.owner_user_id')}: </span>
                  <code class="font-mono text-text">{info().userId}</code>
                </div>
                <div>
                  <span class="text-text-muted">{t('common.created_at')}: </span>
                  <span class="text-text">{formatShortDate(info().createdAt)}</span>
                </div>
                <div>
                  <span class="text-text-muted">{t('admin.admin_tools.tagging_status')}: </span>
                  <Badge variant="secondary">{info().taggingStatus ?? '-'}</Badge>
                </div>
                <div>
                  <span class="text-text-muted">{t('admin.admin_tools.summarization_status')}: </span>
                  <Badge variant="secondary">{info().summarizationStatus ?? '-'}</Badge>
                </div>
                <div>
                  <span class="text-text-muted">{t('admin.admin_tools.embedding_status')}: </span>
                  <Badge variant="secondary">{info().embeddingStatus ?? '-'}</Badge>
                </div>
                <Show when={info().linkInfo}>
                  {link => (
                    <div>
                      <span class="text-text-muted">{t('admin.admin_tools.crawl_status')}: </span>
                      <Badge variant="secondary">
                        {link().crawlStatus ?? '-'} ({link().crawlStatusCode ?? '-'})
                      </Badge>
                    </div>
                  )}
                </Show>
              </div>

              <div class="flex flex-wrap gap-2 border-t border-border pt-3">
                <For each={bookmarkDebugActions}>
                  {action => (
                    <ActionButton
                      variant="outline"
                      size="xs"
                      disabled={info().type !== 'link' && (action.key === 'recrawl' || action.key === 'resummarize')}
                      onClick={makeTriggerActionHandler(info().id, action)}
                    >
                      {t(action.labelKey)}
                    </ActionButton>
                  )}
                </For>
              </div>

              <details class="rounded-[var(--radius-md)] border border-border bg-surface-muted/40 p-3">
                <summary class="cursor-pointer text-xs font-medium text-text-muted">
                  {t('admin.admin_tools.debug_info')}
                </summary>
                <pre class="mt-2 max-h-72 overflow-auto font-mono text-xs text-text-muted">
                  {JSON.stringify(info(), null, 2)}
                </pre>
              </details>
            </div>
          )}
        </Show>
      </SettingsSection>

      <ConfirmDialog
        open={pendingMaintenance() !== null}
        onOpenChange={open => !open && setPendingMaintenance(null)}
        title={t('admin.background_jobs.confirm_action')}
        description={t('admin.background_jobs.confirm_action_description', {
          action: pendingMaintenance()?.label ?? '',
        })}
        confirmLabel={t('actions.confirm')}
        onConfirm={handleConfirmMaintenance}
      />
    </div>
  )
}
