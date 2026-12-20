import type { TagSummary } from '@/api'
import type { JSX } from '@solidjs/web'
import { CheckSquare, GitMerge, Plus, Sparkles, Tag, Trash2 } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { createQuery, invalidateQueries, tagsApi } from '@/api'
import { Badge, Button, ConfirmDialog, EmptyState, PageHeader, Select, Skeleton, toast } from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { CreateTagModal, MergeTagModal, RenameTagModal } from './tag-modals'
import { TagPill } from './tag-pill'

type TagSort = 'name' | 'usage'

export function TagsPage(): JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = createSignal('')
  const [sortBy, setSortBy] = createSignal<TagSort>('usage')
  const [selectionMode, setSelectionMode] = createSignal(false)
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set())

  const [createOpen, setCreateOpen] = createSignal(false)
  const [renameTarget, setRenameTarget] = createSignal<TagSummary | null>(null)
  const [mergeSources, setMergeSources] = createSignal<TagSummary[]>([])
  const [mergeTargetId, setMergeTargetId] = createSignal<string | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<TagSummary | null>(null)
  const [deleteUnusedOpen, setDeleteUnusedOpen] = createSignal(false)
  const [bulkDeleteOpen, setBulkDeleteOpen] = createSignal(false)

  const tagsQuery = createQuery({
    key: ['tags', 'all'] as const,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const filteredTags = createMemo(() => {
    const q = search().trim().toLowerCase()
    const items = (tagsQuery.data()?.tags ?? []).filter(tag => q.length === 0 || tag.name.toLowerCase().includes(q))
    const sorted = [...items]
    if (sortBy() === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name))
    } else {
      sorted.sort((a, b) => (b.numBookmarks ?? 0) - (a.numBookmarks ?? 0) || a.name.localeCompare(b.name))
    }
    return sorted
  })

  const allTags = () => tagsQuery.data()?.tags ?? []
  const humanTags = createMemo(() => filteredTags().filter(tag => (tag.numBookmarksByAttachedType?.human ?? 0) > 0))
  const aiOnlyTags = createMemo(() =>
    filteredTags().filter(
      tag => (tag.numBookmarksByAttachedType?.human ?? 0) === 0 && (tag.numBookmarksByAttachedType?.ai ?? 0) > 0,
    ),
  )
  const unusedTags = createMemo(() => filteredTags().filter(tag => (tag.numBookmarks ?? 0) === 0))
  const totalUnusedCount = createMemo(() => allTags().filter(tag => (tag.numBookmarks ?? 0) === 0).length)

  const selectedTagObjects = createMemo(() => {
    const ids = selectedIds()
    return allTags().filter(tag => ids.has(tag.id))
  })

  function toggleSelection(tagId: string): void {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(tagId)) {
        next.delete(tagId)
      } else {
        next.add(tagId)
      }
      return next
    })
  }

  function handleDropMerge(sourceId: string, targetId: string): void {
    const source = allTags().find(item => item.id === sourceId)
    if (!source) {
      return
    }
    setMergeSources([source])
    setMergeTargetId(targetId)
  }

  async function handleDeleteSingle(): Promise<void> {
    const target = deleteTarget()
    if (!target) {
      return
    }
    try {
      await tagsApi.remove(target.id)
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  async function handleDeleteUnused(): Promise<void> {
    try {
      const res = await tagsApi.deleteUnused()
      toast.success(`${t('tags.unused_tags')} (${res.deletedTags})`)
      invalidateQueries(['tags'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  async function handleBulkDelete(): Promise<void> {
    const ids = Array.from(selectedIds())
    if (ids.length === 0) {
      return
    }
    try {
      await Promise.all(ids.map(async id => tagsApi.remove(id)))
      setSelectedIds(new Set<string>())
      setSelectionMode(false)
      invalidateQueries(['tags'])
      invalidateQueries(['bookmarks'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  function TagSection(props: {
    title: string
    subtitle: string
    tags: TagSummary[]
    emptyMessage: string
    icon?: JSX.Element
  }): JSX.Element {
    return (
      <section class="space-y-3 rounded-[var(--radius-xl)] border border-border bg-surface p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            {props.icon}
            <h2 class="text-base font-semibold text-text">{props.title}</h2>
            <Badge variant="secondary">{props.tags.length}</Badge>
          </div>
          <p class="text-xs text-text-muted">{props.subtitle}</p>
        </div>

        <Show when={props.tags.length > 0} fallback={<p class="text-sm text-text-muted">{props.emptyMessage}</p>}>
          <div class="flex flex-wrap gap-2">
            <For each={props.tags}>
              {tag => (
                <TagPill
                  tag={tag}
                  selectionMode={selectionMode()}
                  selected={selectedIds().has(tag.id)}
                  onToggleSelect={toggleSelection}
                  onRename={setRenameTarget}
                  onMerge={item => {
                    setMergeTargetId(null)
                    setMergeSources([item])
                  }}
                  onDelete={setDeleteTarget}
                  onDropMerge={handleDropMerge}
                />
              )}
            </For>
          </div>
        </Show>
      </section>
    )
  }

  return (
    <div class="space-y-5">
      <PageHeader
        title={t('tags.all_tags')}
        description={t('tags.drag_and_drop_merging_info')}
        icon={<Tag class="h-4 w-4" aria-hidden="true" />}
        actions={
          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={selectionMode() ? 'secondary' : 'outline'}
              onClick={() => {
                setSelectionMode(prev => !prev)
                setSelectedIds(new Set<string>())
              }}
            >
              <CheckSquare class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('actions.select')}</span>
            </Button>
            <Show when={totalUnusedCount() > 0}>
              <Button size="sm" variant="outline" onClick={() => setDeleteUnusedOpen(true)}>
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {t('tags.delete_all_unused_tags')} ({totalUnusedCount()})
                </span>
              </Button>
            </Show>
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('tags.create_tag')}</span>
            </Button>
          </div>
        }
      />

      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="search"
          value={search()}
          placeholder={t('tags.search_placeholder')}
          aria-label={t('tags.search_placeholder')}
          onInput={event => setSearch(event.currentTarget.value)}
          class="lk-field-input h-9 w-full max-w-sm rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
        />

        <div class="flex flex-wrap items-center gap-2">
          <Show when={selectionMode() && selectedIds().size > 0}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setMergeTargetId(null)
                setMergeSources(selectedTagObjects())
              }}
            >
              <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {t('actions.merge')} ({selectedIds().size})
              </span>
            </Button>
            <Button size="sm" variant="danger" onClick={() => setBulkDeleteOpen(true)}>
              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {t('actions.delete')} ({selectedIds().size})
              </span>
            </Button>
          </Show>

          <Select
            aria-label={t('actions.sort.title')}
            value={sortBy()}
            onChange={event => setSortBy(event.currentTarget.value === 'name' ? 'name' : 'usage')}
            options={[
              { value: 'usage', label: t('tags.sort_by_usage') },
              { value: 'name', label: t('tags.sort_by_name') },
            ]}
            containerClass="w-40"
          />
        </div>
      </div>

      <Show
        when={!tagsQuery.isLoading()}
        fallback={
          <div class="space-y-4">
            <Skeleton class="h-32 w-full rounded-[var(--radius-xl)]" />
            <Skeleton class="h-32 w-full rounded-[var(--radius-xl)]" />
          </div>
        }
      >
        <Show
          when={allTags().length > 0}
          fallback={
            <EmptyState
              icon={<Tag class="h-5 w-5" aria-hidden="true" />}
              title={t('tags.none_found')}
              description={t('tags.create_tag_description')}
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus class="h-4 w-4" aria-hidden="true" />
                  <span>{t('tags.create_tag')}</span>
                </Button>
              }
            />
          }
        >
          <div class="space-y-4">
            <TagSection
              title={t('tags.your_tags')}
              subtitle={t('tags.your_tags_info')}
              tags={humanTags()}
              emptyMessage={search().trim().length > 0 ? t('tags.no_tags_match_your_search') : t('tags.no_custom_tags')}
            />

            <TagSection
              title={t('tags.ai_tags')}
              subtitle={t('tags.ai_tags_info')}
              tags={aiOnlyTags()}
              icon={<Sparkles class="h-4 w-4 text-accent" aria-hidden="true" />}
              emptyMessage={search().trim().length > 0 ? t('tags.no_tags_match_your_search') : t('tags.no_ai_tags')}
            />

            <TagSection
              title={t('tags.unused_tags')}
              subtitle={t('tags.unused_tags_info')}
              tags={unusedTags()}
              emptyMessage={
                search().trim().length > 0 ? t('tags.no_unused_tags_match_your_search') : t('tags.no_unused_tags')
              }
            />
          </div>
        </Show>
      </Show>

      <CreateTagModal open={createOpen()} onOpenChange={setCreateOpen} />

      <RenameTagModal
        tag={renameTarget()}
        open={renameTarget() !== null}
        onOpenChange={open => {
          if (!open) {
            setRenameTarget(null)
          }
        }}
      />

      <MergeTagModal
        sourceTags={mergeSources()}
        initialTargetTagId={mergeTargetId()}
        open={mergeSources().length > 0}
        onOpenChange={open => {
          if (!open) {
            setMergeSources([])
            setMergeTargetId(null)
          }
        }}
        onMerged={() => {
          setSelectedIds(new Set<string>())
          setSelectionMode(false)
        }}
      />

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => {
          if (!open) {
            setDeleteTarget(null)
          }
        }}
        destructive
        title={t('actions.delete')}
        description={deleteTarget() ? t('common.delete_named', { name: `#${deleteTarget()!.name}` }) : ''}
        confirmLabel={t('actions.delete')}
        onConfirm={handleDeleteSingle}
      />

      <ConfirmDialog
        open={deleteUnusedOpen()}
        onOpenChange={setDeleteUnusedOpen}
        destructive
        title={t('tags.delete_all_unused_tags')}
        description={t('tags.unused_tags_info')}
        confirmLabel={t('actions.delete')}
        onConfirm={handleDeleteUnused}
      />

      <ConfirmDialog
        open={bulkDeleteOpen()}
        onOpenChange={setBulkDeleteOpen}
        destructive
        title={t('tags.delete_tags')}
        description={`${t('tags.delete_tags')} (${selectedIds().size})?`}
        confirmLabel={t('actions.delete')}
        onConfirm={handleBulkDelete}
      />
    </div>
  )
}
