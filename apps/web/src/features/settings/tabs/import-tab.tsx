import type { ImportSource } from '@liteuni/litekeep-shared/import-export'
import type { ZImportSessionWithStats } from '@liteuni/litekeep-shared/schemas/import-sessions'
import type { JSX } from '@solidjs/web'
import { ArrowLeft, Download, Pause, Play, Trash2, Upload } from '@lucide/solid'
import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js'
import { bookmarksApi, createInfiniteQuery, createMutation, createQuery, importSessionsApi, listsApi } from '@/api'
import {
  ActionButton,
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  FileDropzone,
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
import { A } from '@/router'
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

const importSourceOptions: { value: ImportSource; labelKey: string; fallback: string; accept: string }[] = [
  { value: 'html', labelKey: 'settings.import.browser_bookmarks_html', fallback: 'Browser HTML', accept: '.html,.htm' },
  {
    value: 'litekeep',
    labelKey: 'settings.import.import_bookmarks_from_litekeep_export',
    fallback: 'LiteKeep JSON',
    accept: '.json',
  },
  {
    value: 'karakeep',
    labelKey: 'settings.import.import_bookmarks_from_karakeep_export',
    fallback: 'Karakeep JSON',
    accept: '.json',
  },
  {
    value: 'pocket',
    labelKey: 'settings.import.import_bookmarks_from_pocket_export',
    fallback: 'Pocket',
    accept: '.csv,.html,.json',
  },
  {
    value: 'matter',
    labelKey: 'settings.import.import_bookmarks_from_matter_export',
    fallback: 'Matter',
    accept: '.json,.csv',
  },
  {
    value: 'omnivore',
    labelKey: 'settings.import.import_bookmarks_from_omnivore_export',
    fallback: 'Omnivore',
    accept: '.json,.zip',
  },
  {
    value: 'linkwarden',
    labelKey: 'settings.import.import_bookmarks_from_linkwarden_export',
    fallback: 'Linkwarden',
    accept: '.json',
  },
  {
    value: 'tab-session-manager',
    labelKey: 'settings.import.import_bookmarks_from_tab_session_manager_export',
    fallback: 'Tab Session Manager',
    accept: '.json',
  },
  {
    value: 'mymind',
    labelKey: 'settings.import.import_bookmarks_from_mymind_export',
    fallback: 'MyMind',
    accept: '.json,.csv',
  },
  {
    value: 'instapaper',
    labelKey: 'settings.import.import_bookmarks_from_instapaper_export',
    fallback: 'Instapaper',
    accept: '.csv,.html',
  },
  {
    value: 'readwise-reader',
    labelKey: 'settings.import.import_bookmarks_from_readwise_reader_export',
    fallback: 'Readwise Reader',
    accept: '.csv,.json',
  },
  {
    value: 'onetab',
    labelKey: 'settings.import.import_bookmarks_from_onetab_export',
    fallback: 'OneTab',
    accept: '.txt',
  },
]

function sessionBadgeVariant(
  status: ZImportSessionWithStats['status'],
): 'success' | 'danger' | 'warning' | 'secondary' {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return 'danger'
    case 'paused':
      return 'warning'
    case 'staging':
    case 'pending':
    case 'running':
    case 'archived':
      return 'secondary'
  }
}

type ImportSessionResultFilter = 'all' | 'accepted' | 'rejected' | 'skipped_duplicate' | 'pending'

function ImportSessionDetailView(props: { sessionId: string }): JSX.Element {
  const { t } = useTranslation()
  const [filter, setFilter] = createSignal<ImportSessionResultFilter>('all')

  const sessionQuery = createQuery({
    key: () => ['import-sessions', props.sessionId] as const,
    fetcher: async () => importSessionsApi.get(props.sessionId),
  })

  const resultsQuery = createInfiniteQuery({
    key: () => ['import-sessions', props.sessionId, 'results', filter()] as const,
    fetcher: async cursor => {
      const activeFilter = filter()
      return importSessionsApi.results(props.sessionId, {
        filter: activeFilter === 'all' ? undefined : activeFilter,
        cursor: cursor ?? undefined,
        limit: 50,
      })
    },
    getNextCursor: page => page.nextCursor,
  })

  const allRows = () => resultsQuery.pages().flatMap(page => page.items)

  return (
    <div class="space-y-6">
      <SettingsSection
        title={sessionQuery.data()?.name ?? t('settings.import_sessions.detail.page_title')}
        actions={
          <A
            href="/settings/import"
            class="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-xs font-medium text-text hover:bg-surface-hover"
          >
            <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
            {t('settings.import_sessions.detail.back_to_import')}
          </A>
        }
      >
        <Tabs value={filter()} onValueChange={val => setFilter(val as ImportSessionResultFilter)}>
          <TabList>
            <TabTrigger value="all">{t('settings.import_sessions.detail.filter_all')}</TabTrigger>
            <TabTrigger value="accepted">{t('settings.import_sessions.detail.filter_accepted')}</TabTrigger>
            <TabTrigger value="rejected">{t('settings.import_sessions.detail.filter_rejected')}</TabTrigger>
            <TabTrigger value="skipped_duplicate">{t('settings.import_sessions.detail.filter_duplicates')}</TabTrigger>
            <TabTrigger value="pending">{t('settings.import_sessions.detail.filter_pending')}</TabTrigger>
          </TabList>
        </Tabs>

        <Show when={!resultsQuery.isLoading()} fallback={<Skeleton class="h-40 rounded-[var(--radius-lg)]" />}>
          <Show
            when={allRows().length > 0}
            fallback={<EmptyState title={t('settings.import_sessions.detail.no_results')} />}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('settings.import_sessions.detail.table_title')}</TableHead>
                  <TableHead>{t('common.url')}</TableHead>
                  <TableHead>{t('settings.import_sessions.detail.table_result')}</TableHead>
                  <TableHead class="text-end">{t('settings.import_sessions.detail.table_bookmark')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={allRows()}>
                  {row => (
                    <TableRow>
                      <TableCell class="max-w-xs truncate font-medium">
                        {row.title ?? t('settings.import_sessions.detail.no_title')}
                      </TableCell>
                      <TableCell class="max-w-xs truncate text-xs text-text-muted">{row.url}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.status === 'completed' ? 'success' : row.status === 'failed' ? 'danger' : 'secondary'
                          }
                        >
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell class="text-end text-xs">
                        <Show when={row.resultBookmarkId}>
                          {bmId => (
                            <A href={`/dashboard/preview/${bmId()}`} class="text-accent hover:underline">
                              {t('settings.import_sessions.detail.view_bookmark')}
                            </A>
                          )}
                        </Show>
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>

            <Show when={resultsQuery.hasNextPage()}>
              <div class="flex justify-center pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  loading={resultsQuery.isFetchingNextPage()}
                  onClick={() => void resultsQuery.fetchNextPage()}
                >
                  {t('settings.import_sessions.detail.load_more')}
                </Button>
              </div>
            </Show>
          </Show>
        </Show>
      </SettingsSection>
    </div>
  )
}

/**
 * Bookmark export downloads, multi-format client import uploader, and import session progress monitor
 */
export function ImportTab(props: { sessionId?: string }): JSX.Element {
  const { t } = useTranslation()

  const [source, setSource] = createSignal<ImportSource>('html')
  const [importing, setImporting] = createSignal(false)
  const [importProgress, setImportProgress] = createSignal<{ done: number; total: number } | null>(null)
  const [importError, setImportError] = createSignal<string | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<ZImportSessionWithStats | null>(null)

  const sessionsQuery = createQuery({
    key: ['import-sessions'] as const,
    enabled: () => props.sessionId === undefined,
    fetcher: async () => importSessionsApi.list(),
  })

  // Poll active import sessions so progress bars update without manual refresh
  createEffect(
    () => {
      if (props.sessionId !== undefined) return false
      const list = sessionsQuery.data()?.sessions ?? []
      return list.some(s => s.status === 'pending' || s.status === 'running' || s.status === 'staging')
    },
    hasActive => {
      if (!hasActive) return
      const timer = setInterval(() => {
        void sessionsQuery.refetch()
      }, 3000)
      onCleanup(() => clearInterval(timer))
    },
  )

  const deleteMutation = createMutation({
    mutationFn: async (id: string) => importSessionsApi.remove(id),
    invalidateKeys: [['import-sessions']],
    onSuccess: () => showSuccessToast('Import session deleted'),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleConfirmDeleteSession = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  const handleSessionAction = async (action: 'pause' | 'resume' | 'finalize', sessionId: string): Promise<void> => {
    if (action === 'pause') await importSessionsApi.pause(sessionId)
    else if (action === 'resume') await importSessionsApi.resume(sessionId)
    else await importSessionsApi.finalize(sessionId)
    await sessionsQuery.refetch()
  }

  const currentSourceMeta = () => importSourceOptions.find(opt => opt.value === source()) ?? importSourceOptions[0]

  async function handleFiles(files: File[]): Promise<void> {
    const file = files[0]
    if (file === undefined || importing()) return

    setImporting(true)
    setImportError(null)
    setImportProgress(null)

    try {
      const rootListName = file.name.replace(/\.[^.]+$/, '') || 'Imported Bookmarks'
      const { importBookmarksFromFile } = await import('@liteuni/litekeep-shared/import-export')
      const result = await importBookmarksFromFile({
        file,
        source: source(),
        rootListName,
        deps: {
          createList: async input => listsApi.create(input),
          createImportSession: async input => importSessionsApi.create(input),
          stageImportedBookmarks: async input => importSessionsApi.addBookmarks(input.importSessionId, input.bookmarks),
          finalizeImportStaging: async sessionId => importSessionsApi.finalize(sessionId),
        },
        onProgress: (_sessionId, done, total) => setImportProgress({ done, total }),
      })

      await sessionsQuery.refetch()
      pushToast({
        title: `Queued ${result.counts.total} bookmark(s) for import`,
        variant: 'success',
      })
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : t('settings.import.invalid_file', { name: currentSourceMeta().fallback })
      setImportError(msg)
      showErrorToast(t('settings.import.invalid_file', { name: currentSourceMeta().fallback }), error)
    } finally {
      setImporting(false)
    }
  }

  const makeSessionActionHandler =
    (action: 'pause' | 'resume' | 'finalize', sessionId: string): (() => Promise<void>) =>
    async () =>
      handleSessionAction(action, sessionId)

  return (
    <Show when={props.sessionId === undefined} fallback={<ImportSessionDetailView sessionId={props.sessionId!} />}>
      <div class="space-y-6">
        <SettingsSection
          title={t('settings.import.export_title')}
          description={t('settings.import.export_links_and_notes')}
        >
          <div class="flex flex-wrap gap-3">
            <a
              href={bookmarksApi.exportUrl('json')}
              download
              class="inline-flex h-9 items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-surface-hover"
            >
              <Download class="h-4 w-4" aria-hidden="true" />
              {t('settings.import.export_format_json')}
            </a>
            <a
              href={bookmarksApi.exportUrl('netscape')}
              download
              class="inline-flex h-9 items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-surface-hover"
            >
              <Download class="h-4 w-4" aria-hidden="true" />
              {t('settings.import.export_format_netscape')}
            </a>
          </div>
        </SettingsSection>

        <SettingsSection
          title={t('settings.import.import_title')}
          description={t('settings.import.import_description')}
        >
          <Show when={importError()}>{msg => <Alert variant="danger">{msg()}</Alert>}</Show>

          <Select
            label={t('common.source')}
            value={source()}
            disabled={importing()}
            options={importSourceOptions.map(opt => {
              const translated = t(opt.labelKey)
              return {
                value: opt.value,
                label: translated === opt.labelKey ? opt.fallback : translated,
              }
            })}
            onChange={event => setSource(event.currentTarget.value as ImportSource)}
            class="max-w-sm"
          />

          <FileDropzone
            accept={currentSourceMeta().accept}
            disabled={importing()}
            loading={importing()}
            label={t('settings.import.import_from', { name: currentSourceMeta().fallback })}
            description={t('settings.import.import_description')}
            onFiles={handleFiles}
            onError={msg => setImportError(msg)}
          />

          <Show when={importProgress()}>
            {prog => (
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs text-text-muted">
                  <span>{t('settings.import.progress', { done: prog().done, total: prog().total })}</span>
                  <span class="tabular-nums">
                    {prog().total > 0 ? Math.round((prog().done / prog().total) * 100) : 0}%
                  </span>
                </div>
                <div class="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    class="h-full rounded-full bg-accent transition-all"
                    style={{
                      width: `${prog().total > 0 ? Math.round((prog().done / prog().total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </Show>
        </SettingsSection>

        <SettingsSection
          title={t('settings.import_sessions.title')}
          description={t('settings.import_sessions.description')}
        >
          <Show when={!sessionsQuery.isLoading()} fallback={<Skeleton class="h-32 rounded-[var(--radius-lg)]" />}>
            <Show
              when={(sessionsQuery.data()?.sessions.length ?? 0) > 0}
              fallback={
                <EmptyState
                  icon={<Upload class="h-5 w-5" aria-hidden="true" />}
                  title={t('settings.import_sessions.no_sessions')}
                  description={t('settings.import_sessions.no_sessions_detail')}
                />
              }
            >
              <div class="space-y-3">
                <For each={sessionsQuery.data()?.sessions ?? []}>
                  {session => {
                    const total = () => Math.max(1, session.totalBookmarks)
                    const done = () => session.completedBookmarks + session.failedBookmarks
                    const pct = () => Math.min(100, Math.round((done() / total()) * 100))

                    return (
                      <div class="space-y-3 rounded-[var(--radius-lg)] border border-border p-4">
                        <div class="flex flex-wrap items-start justify-between gap-2">
                          <div class="space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                              <p class="font-medium text-text">{session.name}</p>
                              <Badge variant={sessionBadgeVariant(session.status)}>
                                {t(`settings.import_sessions.status.${session.status}`)}
                              </Badge>
                            </div>
                            <p class="text-xs text-text-muted">
                              {t('settings.import_sessions.created_at', { time: formatShortDate(session.createdAt) })}
                            </p>
                          </div>

                          <div class="flex flex-wrap items-center gap-1.5">
                            <Show when={session.status === 'running' || session.status === 'pending'}>
                              <ActionButton
                                variant="outline"
                                size="xs"
                                onClick={makeSessionActionHandler('pause', session.id)}
                              >
                                <Pause class="h-3.5 w-3.5" aria-hidden="true" />
                                {t('settings.import_sessions.pause_session')}
                              </ActionButton>
                            </Show>
                            <Show when={session.status === 'paused'}>
                              <ActionButton
                                variant="outline"
                                size="xs"
                                onClick={makeSessionActionHandler('resume', session.id)}
                              >
                                <Play class="h-3.5 w-3.5" aria-hidden="true" />
                                {t('settings.import_sessions.resume_session')}
                              </ActionButton>
                            </Show>
                            <Show when={session.status === 'staging'}>
                              <ActionButton
                                variant="outline"
                                size="xs"
                                onClick={makeSessionActionHandler('finalize', session.id)}
                              >
                                {t('settings.import_sessions.finalize_staging')}
                              </ActionButton>
                            </Show>
                            <A
                              href={`/settings/import/${session.id}`}
                              class="inline-flex h-7 items-center rounded-[var(--radius-sm)] border border-border px-2.5 text-xs font-medium text-text hover:bg-surface-hover"
                            >
                              {t('settings.import_sessions.view_details')}
                            </A>
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={t('settings.import_sessions.delete_session')}
                              onClick={() => setDeleteTarget(session)}
                              class="text-danger hover:text-danger"
                            >
                              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        <div class="space-y-1.5">
                          <div class="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                            <div class="h-full rounded-full bg-accent transition-all" style={{ width: `${pct()}%` }} />
                          </div>
                          <div class="flex flex-wrap gap-3 text-xs text-text-muted tabular-nums">
                            <span>
                              {t('settings.import_sessions.badges.completed', { count: session.completedBookmarks })}
                            </span>
                            <span>
                              {t('settings.import_sessions.badges.processing', { count: session.processingBookmarks })}
                            </span>
                            <span>
                              {t('settings.import_sessions.badges.pending', { count: session.pendingBookmarks })}
                            </span>
                            <span>
                              {t('settings.import_sessions.badges.failed', { count: session.failedBookmarks })}
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </SettingsSection>

        <ConfirmDialog
          open={deleteTarget() !== null}
          onOpenChange={open => !open && setDeleteTarget(null)}
          title={t('settings.import_sessions.delete_dialog_title')}
          description={t('settings.import_sessions.delete_dialog_description', { name: deleteTarget()?.name ?? '' })}
          confirmLabel={t('actions.delete')}
          destructive
          onConfirm={handleConfirmDeleteSession}
        />
      </div>
    </Show>
  )
}
