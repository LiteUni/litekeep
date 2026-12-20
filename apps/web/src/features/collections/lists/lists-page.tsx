import type { ListTreeNode } from './lists-tree'
import type { JSX } from '@solidjs/web'
import { Archive, ChevronDown, ChevronRight, FolderKanban, Globe, Plus, Sparkles, Star, Users } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import { Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton, toast } from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { A } from '@/router'
import { EditListModal } from './edit-list-modal'
import { buildListTree } from './lists-tree'
import { PendingInvitationsCard } from './pending-invitations-card'

function ListTreeRow(props: {
  node: ListTreeNode
  stats: Record<string, number>
  collapsedMap: Record<string, boolean>
  onToggleCollapse: (id: string) => void
  onAddSubList: (parentId: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = createSignal(false)

  const hasChildren = () => props.node.children.length > 0
  const isCollapsed = () => props.collapsedMap[props.node.list.id] === true
  const count = () => props.stats[props.node.list.id]
  const canDropBookmark = () => props.node.list.type === 'manual' && props.node.list.userRole !== 'viewer'

  async function handleBookmarkDrop(bookmarkId: string): Promise<void> {
    if (!canDropBookmark()) {
      return
    }
    try {
      await listsApi.addBookmark(props.node.list.id, bookmarkId)
      toast.success(
        t('toasts.bookmarks.moved_to_list', {
          list: `${props.node.list.icon} ${props.node.list.name}`,
        }),
      )
      invalidateQueries(['lists'])
      invalidateQueries(['bookmarks'])
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  return (
    <div class="space-y-1">
      <div
        onDragOver={event => {
          if (!canDropBookmark()) {
            return
          }
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={event => {
          event.preventDefault()
          setDragOver(false)
          const bookmarkId = event.dataTransfer?.getData('text/bookmark-id')
          if (bookmarkId !== undefined && bookmarkId.length > 0) {
            void handleBookmarkDrop(bookmarkId)
          }
        }}
        style={{ 'padding-inline-start': `${props.node.depth * 20 + 8}px` }}
        class={cn(
          'group flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border px-3 py-2.5 transition-colors',
          dragOver()
            ? 'border-accent bg-accent-soft/60'
            : 'border-border bg-surface hover:border-border-strong hover:bg-surface-hover/40',
        )}
      >
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <Show when={hasChildren()} fallback={<span class="h-6 w-6 shrink-0" aria-hidden="true" />}>
            <button
              type="button"
              aria-label={isCollapsed() ? t('actions.expand') : t('actions.collapse')}
              aria-expanded={!isCollapsed() ? 'true' : 'false'}
              onClick={() => props.onToggleCollapse(props.node.list.id)}
              class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
            >
              <Show when={isCollapsed()} fallback={<ChevronDown class="h-4 w-4" aria-hidden="true" />}>
                <ChevronRight class="h-4 w-4" aria-hidden="true" />
              </Show>
            </button>
          </Show>

          <A href={`/dashboard/lists/${props.node.list.id}`} class="flex min-w-0 flex-1 items-center gap-2.5">
            <span class="text-lg leading-none">{props.node.list.icon}</span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="truncate text-sm font-semibold text-text">{props.node.list.name}</span>
                <Show when={props.node.list.type === 'smart'}>
                  <Badge variant="accent" class="gap-1 text-[10px]">
                    <Sparkles class="h-2.5 w-2.5" aria-hidden="true" />
                    <span>{t('lists.smart_badge')}</span>
                  </Badge>
                </Show>
                <Show when={props.node.list.public}>
                  <Globe class="h-3.5 w-3.5 text-success" aria-label={t('lists.privacy.public')} />
                </Show>
                <Show when={props.node.list.hasCollaborators}>
                  <Users class="h-3.5 w-3.5 text-text-muted" aria-label={t('lists.privacy.shared')} />
                </Show>
              </div>
              <Show when={props.node.list.description}>
                {desc => <p class="truncate text-xs text-text-muted">{desc()}</p>}
              </Show>
            </div>
          </A>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <Show when={count() !== undefined}>
            <Badge variant="secondary" class="tabular-nums">
              {count()}
            </Badge>
          </Show>
          <Show when={props.node.list.userRole === 'owner'}>
            <button
              type="button"
              onClick={() => props.onAddSubList(props.node.list.id)}
              title={t('lists.new_nested_list')}
              aria-label={t('lists.new_nested_list')}
              class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-surface-hover hover:text-text"
            >
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Show>
        </div>
      </div>

      <Show when={hasChildren() && !isCollapsed()}>
        <div class="space-y-1">
          <For each={props.node.children} keyed={child => child.list.id}>
            {child => (
              <ListTreeRow
                node={child()}
                stats={props.stats}
                collapsedMap={props.collapsedMap}
                onToggleCollapse={props.onToggleCollapse}
                onAddSubList={props.onAddSubList}
              />
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export function ListsPage(): JSX.Element {
  const { t } = useTranslation()
  const [createOpen, setCreateOpen] = createSignal(false)
  const [createType, setCreateType] = createSignal<'manual' | 'smart'>('manual')
  const [createParentId, setCreateParentId] = createSignal<string | null>(null)
  const [collapsedMap, setCollapsedMap] = createSignal<Record<string, boolean>>({})

  const listsQuery = createQuery({
    key: ['lists'] as const,
    fetcher: async () => listsApi.list(),
  })

  const statsQuery = createQuery({
    key: ['lists', 'stats'] as const,
    fetcher: async () => listsApi.stats(),
  })

  const allLists = () => listsQuery.data()?.lists ?? []
  const tree = createMemo(() => buildListTree(allLists()))
  const stats = () => statsQuery.data()?.stats ?? {}

  function openCreate(type: 'manual' | 'smart', parentId: string | null = null): void {
    setCreateType(type)
    setCreateParentId(parentId)
    setCreateOpen(true)
  }

  function toggleCollapse(id: string): void {
    setCollapsedMap(prev => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div class="space-y-6">
      <PageHeader
        title={t('lists.your_lists')}
        icon={<FolderKanban class="h-4 w-4" aria-hidden="true" />}
        actions={
          <div class="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => openCreate('smart')}>
              <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.new_smart_list')}</span>
            </Button>
            <Button size="sm" variant="primary" onClick={() => openCreate('manual')}>
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.new_manual_list')}</span>
            </Button>
          </div>
        }
      />

      <PendingInvitationsCard />

      <div class="grid gap-3 sm:grid-cols-2">
        <A href="/dashboard/favourites">
          <Card class="transition-colors hover:border-border-strong">
            <CardContent class="flex items-center gap-3 p-4">
              <div class="flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] bg-warning-soft text-warning">
                <Star class="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p class="font-semibold text-text">{t('lists.favourites')}</p>
                <p class="text-xs text-text-muted">{t('lists.favourites_description')}</p>
              </div>
            </CardContent>
          </Card>
        </A>
        <A href="/dashboard/archive">
          <Card class="transition-colors hover:border-border-strong">
            <CardContent class="flex items-center gap-3 p-4">
              <div class="flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] bg-surface-muted text-text-muted">
                <Archive class="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p class="font-semibold text-text">{t('common.archive')}</p>
                <p class="text-xs text-text-muted">{t('lists.archive_description')}</p>
              </div>
            </CardContent>
          </Card>
        </A>
      </div>

      <Show
        when={!listsQuery.isLoading()}
        fallback={
          <div class="space-y-2">
            <Skeleton class="h-14 w-full rounded-[var(--radius-lg)]" />
            <Skeleton class="h-14 w-full rounded-[var(--radius-lg)]" />
            <Skeleton class="h-14 w-full rounded-[var(--radius-lg)]" />
          </div>
        }
      >
        <Show
          when={tree().length > 0}
          fallback={
            <EmptyState
              icon={<FolderKanban class="h-5 w-5" aria-hidden="true" />}
              title={t('lists.no_lists_yet')}
              description={t('lists.no_lists_yet_description')}
              action={
                <Button size="sm" onClick={() => openCreate('manual')}>
                  <Plus class="h-4 w-4" aria-hidden="true" />
                  <span>{t('lists.new_list')}</span>
                </Button>
              }
            />
          }
        >
          <div class="space-y-1.5">
            <For each={tree()} keyed={node => node.list.id}>
              {node => (
                <ListTreeRow
                  node={node()}
                  stats={stats()}
                  collapsedMap={collapsedMap()}
                  onToggleCollapse={toggleCollapse}
                  onAddSubList={parentId => openCreate('manual', parentId)}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>

      <EditListModal
        open={createOpen()}
        onOpenChange={setCreateOpen}
        initialType={createType()}
        defaultParentId={createParentId()}
      />
    </div>
  )
}
