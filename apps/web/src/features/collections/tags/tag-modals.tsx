import type { TagSummary } from '@/api'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, createSignal, Show } from 'solid-js'
import { createQuery, invalidateQueries, tagsApi } from '@/api'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  toast,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'

export function CreateTagModal(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (tag: { id: string; name: string }) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = createSignal('')
  const [saving, setSaving] = createSignal(false)

  createEffect(
    () => props.open,
    open => {
      if (open) {
        setName('')
      }
    },
  )

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const clean = name().trim()
    if (clean.length === 0 || saving()) {
      return
    }
    setSaving(true)
    try {
      const created = await tagsApi.create(clean)
      toast.success(t('toasts.tags.created'))
      invalidateQueries(['tags'])
      props.onOpenChange(false)
      props.onCreated?.(created)
    } catch (err) {
      showApiErrorToast(err, t('toasts.tags.failed_to_create'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('tags.create_tag')}</DialogTitle>
          <DialogDescription>{t('tags.create_tag_description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => void handleSubmit(event)} class="mt-4 space-y-4">
          <div class="space-y-1">
            <label for="new-tag-name" class="block text-sm font-medium text-text">
              {t('tags.tag_name')}
            </label>
            <input
              id="new-tag-name"
              type="text"
              value={name()}
              placeholder={t('tags.enter_tag_name')}
              onInput={event => setName(event.currentTarget.value)}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={saving()} disabled={name().trim().length === 0}>
              {t('actions.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RenameTagModal(props: {
  tag: TagSummary | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onRenamed?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = createSignal('')
  const [saving, setSaving] = createSignal(false)

  createEffect(
    () => ({ open: props.open, tag: props.tag }),
    ({ open, tag }) => {
      if (open && tag) {
        setName(tag.name)
      }
    },
  )

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const tag = props.tag
    const clean = name().trim()
    if (!tag || clean.length === 0 || saving()) {
      return
    }
    setSaving(true)
    try {
      await tagsApi.update(tag.id, clean)
      toast.success(t('toasts.tags.updated'))
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
      props.onOpenChange(false)
      props.onRenamed?.()
    } catch (err) {
      showApiErrorToast(err, t('toasts.tags.failed_to_update'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('tags.rename_tag')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={event => void handleSubmit(event)} class="mt-4 space-y-4">
          <div class="space-y-1">
            <label for="rename-tag-input" class="block text-sm font-medium text-text">
              {t('tags.tag_name')}
            </label>
            <input
              id="rename-tag-input"
              type="text"
              value={name()}
              placeholder={t('tags.enter_tag_name')}
              onInput={event => setName(event.currentTarget.value)}
              class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={saving()} disabled={name().trim().length === 0}>
              {t('actions.rename')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function MergeTagModal(props: {
  sourceTags: TagSummary[]
  initialTargetTagId?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onMerged?: (targetTagId: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [targetId, setTargetId] = createSignal('')
  const [merging, setMerging] = createSignal(false)

  const allTagsQuery = createQuery({
    key: ['tags', 'merge-picker'] as const,
    enabled: () => props.open,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const sourceIds = createMemo(() => new Set(props.sourceTags.map(item => item.id)))
  const destinationOptions = createMemo(() =>
    (allTagsQuery.data()?.tags ?? [])
      .filter(item => !sourceIds().has(item.id))
      .sort((a, b) => a.name.localeCompare(b.name)),
  )

  createEffect(
    () => ({
      open: props.open,
      preferred: props.initialTargetTagId,
      options: destinationOptions(),
    }),
    ({ open, preferred, options }) => {
      if (!open) {
        return
      }
      if (preferred !== undefined && preferred !== null && !sourceIds().has(preferred)) {
        setTargetId(preferred)
      } else if (options.length > 0 && !options.some(item => item.id === targetId())) {
        setTargetId(options[0].id)
      }
    },
  )

  async function handleMerge(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (targetId().length === 0 || props.sourceTags.length === 0 || merging()) {
      return
    }
    setMerging(true)
    try {
      await tagsApi.merge(
        targetId(),
        props.sourceTags.map(item => item.id),
      )
      toast.success(t('cleanups.duplicate_tags.merged'))
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
      props.onOpenChange(false)
      props.onMerged?.(targetId())
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setMerging(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('tags.merge_tag')}</DialogTitle>
          <Show when={props.sourceTags.length > 0}>
            <DialogDescription>{props.sourceTags.map(item => `#${item.name}`).join(', ')}</DialogDescription>
          </Show>
        </DialogHeader>
        <form onSubmit={event => void handleMerge(event)} class="mt-4 space-y-4">
          <Select
            label={t('lists.destination_list')}
            value={targetId()}
            onChange={event => setTargetId(event.currentTarget.value)}
            options={destinationOptions().map(item => ({
              value: item.id,
              label: `#${item.name} (${item.numBookmarks ?? 0})`,
            }))}
          />

          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={merging()} disabled={targetId().length === 0}>
              {t('actions.merge')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
