import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { RefreshCw, Sparkles, Tag, Trash2 } from '@lucide/solid'
import { Show } from 'solid-js'
import { adminApi, bookmarksApi, createMutation } from '@/api'
import { ActionButton, Badge, Button, IconButton, MarkdownView, Spinner, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useAuthSession, useClientConfig } from '@/session'
import { invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'

export function SummarizeBookmarkArea(props: {
  bookmark: ZBookmark
  onUpdated?: (updated: ZBookmark) => void
}): JSX.Element {
  const { t } = useTranslation()
  const { config } = useClientConfig()
  const { isAdmin } = useAuthSession()

  const summarizeMutation = createMutation({
    mutationFn: async () => bookmarksApi.summarize(props.bookmark.id),
    onSuccess: () => {
      invalidateBookmarkQueries()
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  const clearMutation = createMutation({
    mutationFn: async () => bookmarksApi.update(props.bookmark.id, { summary: null }),
    onSuccess: updated => {
      invalidateBookmarkQueries()
      props.onUpdated?.(updated)
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  const retagMutation = createMutation({
    mutationFn: async () => adminApi.triggerBookmarkAction(props.bookmark.id, 'retag'),
    onSuccess: () => {
      toast.success(t('admin.admin_tools.retag_queued'))
      invalidateBookmarkQueries()
    },
    onError: err => showApiErrorToast(err, t('common.something_went_wrong')),
  })

  const aiEnabled = () => config().inference.isConfigured
  const isSummarizing = () => summarizeMutation.isPending() || props.bookmark.summarizationStatus === 'pending'
  const isTaggingPending = () => props.bookmark.taggingStatus === 'pending'
  const hasSummary = () =>
    props.bookmark.summary !== undefined && props.bookmark.summary !== null && props.bookmark.summary.length > 0

  const handleRetag = async (): Promise<unknown> => retagMutation.mutateAsync(undefined)

  return (
    <div class="space-y-3 rounded-[var(--radius-lg)] border border-border bg-surface-muted/40 p-3.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Sparkles class="h-4 w-4 text-accent" aria-hidden="true" />
          <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.summary')}</span>
          <Show when={isTaggingPending()}>
            <Badge variant="accent" class="gap-1">
              <Spinner size="xs" />
              <span>{t('tags.ai_tags')}</span>
            </Badge>
          </Show>
          <Show when={!isTaggingPending() && props.bookmark.taggingStatus === 'failure'}>
            <Badge variant="warning">{t('tags.ai_tags')}</Badge>
          </Show>
        </div>

        <div class="flex items-center gap-1">
          <Show when={aiEnabled() && isAdmin()}>
            <ActionButton size="xs" variant="ghost" loading={retagMutation.isPending()} onClick={handleRetag}>
              <Tag class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('admin.admin_tools.retag')}</span>
            </ActionButton>
          </Show>
          <Show when={hasSummary() && aiEnabled()}>
            <IconButton
              size="xs"
              variant="ghost"
              label={t('actions.resummarize')}
              loading={isSummarizing()}
              onClick={() => void summarizeMutation.mutateAsync(undefined)}
            >
              <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton
              size="xs"
              variant="ghost"
              label={t('actions.delete_summary')}
              loading={clearMutation.isPending()}
              onClick={() => void clearMutation.mutateAsync(undefined)}
            >
              <Trash2 class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
            </IconButton>
          </Show>
        </div>
      </div>

      <Show
        when={hasSummary() ? props.bookmark.summary : null}
        fallback={
          <Show
            when={aiEnabled()}
            fallback={<p class="text-xs text-text-muted">{t('bookmark_editor.summary_help')}</p>}
          >
            <Button
              size="sm"
              variant="secondary"
              loading={isSummarizing()}
              onClick={() => void summarizeMutation.mutateAsync(undefined)}
            >
              <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('actions.summarize_with_ai')}</span>
            </Button>
          </Show>
        }
      >
        {summaryText => <MarkdownView content={summaryText()} class="text-sm leading-relaxed" />}
      </Show>
    </div>
  )
}
