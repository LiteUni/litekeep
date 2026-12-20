import type { TagSummary } from '@/api'
import type { JSX } from '@solidjs/web'
import { Tags, Trash2 } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { createMutation, createQuery, tagsApi } from '@/api'
import { ActionButton, Badge, Button, ConfirmDialog, EmptyState, Select, Skeleton } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

function normalizeTagKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
}

/**
 * Duplicate tag merger and unused tag cleanup utilities
 */
export function CleanupsTab(): JSX.Element {
  const { t } = useTranslation()

  const tagsQuery = createQuery({
    key: ['tags', 'cleanup'] as const,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const [primarySelection, setPrimarySelection] = createSignal<Record<string, string>>({})
  const [confirmUnusedOpen, setConfirmUnusedOpen] = createSignal(false)

  const mergeMutation = createMutation({
    mutationFn: async (input: { intoTagId: string; fromTagIds: string[] }) =>
      tagsApi.merge(input.intoTagId, input.fromTagIds),
    invalidateKeys: [['tags']],
    onSuccess: res => showSuccessToast(`Merged ${res.deletedTags.length} duplicate tag(s)`),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteUnusedMutation = createMutation({
    mutationFn: async () => tagsApi.deleteUnused(),
    invalidateKeys: [['tags']],
    onSuccess: res => showSuccessToast(`Removed ${res.deletedTags} unused tag(s)`),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleConfirmDeleteUnused = async (): Promise<void> => {
    await deleteUnusedMutation.mutateAsync(undefined)
  }

  const duplicateGroups = createMemo(() => {
    const groups = new Map<string, TagSummary[]>()
    for (const tag of tagsQuery.data()?.tags ?? []) {
      const key = normalizeTagKey(tag.name)
      const list = groups.get(key)
      if (list) {
        list.push(tag)
      } else {
        groups.set(key, [tag])
      }
    }
    return Array.from(groups.entries())
      .filter(([, group]) => group.length > 1)
      .map(([normalized, group]) => ({ normalized, group }))
  })

  const unusedCount = createMemo(
    () => (tagsQuery.data()?.tags ?? []).filter(tag => (tag.numBookmarks ?? 0) === 0).length,
  )

  const makeMergeHandler = (normalized: string, group: TagSummary[]): (() => Promise<unknown>) => {
    return async () => {
      const targetId = primarySelection()[normalized] ?? group[0]?.id ?? ''
      const fromTagIds = group.filter(item => item.id !== targetId).map(item => item.id)
      return mergeMutation.mutateAsync({ intoTagId: targetId, fromTagIds })
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title="Unused tags"
        description="Remove tags that are no longer attached to any bookmark."
        actions={
          <Button variant="outline" size="sm" disabled={unusedCount() === 0} onClick={() => setConfirmUnusedOpen(true)}>
            <Trash2 class="h-4 w-4" aria-hidden="true" />
            Delete unused ({unusedCount()})
          </Button>
        }
      >
        <p class="text-sm text-text-muted">
          {unusedCount() > 0
            ? `${unusedCount()} unused tag(s) detected in your library.`
            : 'All tags are currently attached to at least one bookmark.'}
        </p>
      </SettingsSection>

      <SettingsSection
        title="Duplicate tag detector"
        description="Groups tags that differ only by casing, spacing, hyphens, or underscores so you can merge them safely."
      >
        <Show when={!tagsQuery.isLoading()} fallback={<Skeleton class="h-32 rounded-[var(--radius-lg)]" />}>
          <Show
            when={duplicateGroups().length > 0}
            fallback={
              <EmptyState
                icon={<Tags class="h-5 w-5" aria-hidden="true" />}
                title="No duplicate tags found"
                description="Your tag taxonomy has no case or separator collisions."
              />
            }
          >
            <div class="space-y-3">
              <For each={duplicateGroups()}>
                {entry => {
                  const defaultTagId = () => entry.group[0]?.id ?? ''
                  const targetTagId = () => primarySelection()[entry.normalized] ?? defaultTagId()

                  return (
                    <div class="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <For each={entry.group}>
                          {tag => (
                            <Badge variant={tag.id === targetTagId() ? 'accent' : 'secondary'}>
                              {tag.name} ({tag.numBookmarks ?? 0})
                            </Badge>
                          )}
                        </For>
                      </div>
                      <div class="flex shrink-0 items-center gap-2">
                        <Select
                          aria-label={`Target tag for ${entry.normalized}`}
                          value={targetTagId()}
                          options={entry.group.map(tag => ({ value: tag.id, label: tag.name }))}
                          onChange={event => {
                            const val = event.currentTarget.value
                            setPrimarySelection(prev => ({ ...prev, [entry.normalized]: val }))
                          }}
                          class="min-w-36"
                        />
                        <ActionButton size="sm" onClick={makeMergeHandler(entry.normalized, entry.group)}>
                          {t('actions.merge')}
                        </ActionButton>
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
        open={confirmUnusedOpen()}
        onOpenChange={setConfirmUnusedOpen}
        title="Delete unused tags?"
        description="Removes all tags that currently have zero bookmarks."
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteUnused}
      />
    </div>
  )
}
