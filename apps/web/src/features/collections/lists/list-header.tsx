import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { JSX } from '@solidjs/web'
import {
  ArrowLeft,
  FolderPlus,
  GitMerge,
  Globe,
  Lock,
  LogOut,
  Pencil,
  Share2,
  Sparkles,
  Trash2,
  Users,
} from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { invalidateQueries, listsApi } from '@/api'
import { Badge, Button, Checkbox, ConfirmDialog, toast } from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { A, useNavigate } from '@/router'
import { EditListModal } from './edit-list-modal'
import { ManageCollaboratorsModal } from './manage-collaborators-modal'
import { MergeListModal } from './merge-list-modal'
import { ShareListModal } from './share-list-modal'

export interface ListHeaderProps {
  list: ZBookmarkList
  itemCount?: number
  onUpdated?: () => void
}

export function ListHeader(props: ListHeaderProps): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const [editOpen, setEditOpen] = createSignal(false)
  const [newChildOpen, setNewChildOpen] = createSignal(false)
  const [shareOpen, setShareOpen] = createSignal(false)
  const [collabOpen, setCollabOpen] = createSignal(false)
  const [mergeOpen, setMergeOpen] = createSignal(false)
  const [deleteOpen, setDeleteOpen] = createSignal(false)
  const [deleteChildren, setDeleteChildren] = createSignal(false)
  const [leaveOpen, setLeaveOpen] = createSignal(false)

  const isOwner = () => props.list.userRole === 'owner'
  const canEdit = () => props.list.userRole === 'owner' || props.list.userRole === 'editor'

  async function handleDelete(): Promise<void> {
    try {
      await listsApi.remove(props.list.id, deleteChildren())
      toast.success(t('toasts.lists.deleted'))
      invalidateQueries(['lists'])
      navigate('/dashboard/lists', { replace: true })
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  async function handleLeave(): Promise<void> {
    try {
      await listsApi.leave(props.list.id)
      toast.success(t('lists.leave_list.success'))
      invalidateQueries(['lists'])
      navigate('/dashboard/lists', { replace: true })
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  return (
    <div class="space-y-3 border-b border-border pb-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <A
            href="/dashboard/lists"
            class="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-text-muted hover:bg-surface-hover hover:text-text"
            aria-label={t('lists.all_lists')}
          >
            <ArrowLeft class="h-4 w-4" aria-hidden="true" />
          </A>
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-lg)] bg-surface-muted text-xl">
            {props.list.icon}
          </span>
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="truncate text-xl font-semibold tracking-tight text-text">{props.list.name}</h1>
              <Show when={props.list.type === 'smart'}>
                <Badge variant="accent" class="gap-1">
                  <Sparkles class="h-3 w-3" aria-hidden="true" />
                  <span>{t('lists.smart_badge')}</span>
                </Badge>
              </Show>
              <Badge variant={props.list.public ? 'success' : 'outline'} class="gap-1">
                <Show when={props.list.public} fallback={<Lock class="h-3 w-3" aria-hidden="true" />}>
                  <Globe class="h-3 w-3" aria-hidden="true" />
                </Show>
                <span>
                  {props.list.public
                    ? t('lists.privacy.public')
                    : props.list.hasCollaborators
                      ? t('lists.privacy.shared')
                      : t('lists.privacy.private')}
                </span>
              </Badge>
              <Show when={props.itemCount !== undefined}>
                <Badge variant="secondary">{t('lists.items_count', { count: props.itemCount ?? 0 })}</Badge>
              </Show>
            </div>
            <Show when={props.list.description}>{desc => <p class="text-sm text-text-muted">{desc()}</p>}</Show>
            <Show when={props.list.type === 'smart' && props.list.query}>
              {q => (
                <p class="font-mono text-xs text-text-subtle">
                  {t('lists.search_query')}: {q()}
                </p>
              )}
            </Show>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Show when={canEdit()}>
            <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('actions.edit')}</span>
            </Button>
          </Show>
          <Show when={isOwner()}>
            <Button size="sm" variant="outline" onClick={() => setNewChildOpen(true)}>
              <FolderPlus class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.new_nested_list')}</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShareOpen(true)}>
              <Share2 class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.share_list')}</span>
            </Button>
          </Show>
          <Show when={props.list.type === 'manual'}>
            <Button size="sm" variant="outline" onClick={() => setCollabOpen(true)}>
              <Users class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.collaborators.collaborators')}</span>
            </Button>
          </Show>
          <Show when={isOwner() && props.list.type === 'manual'}>
            <Button size="sm" variant="outline" onClick={() => setMergeOpen(true)}>
              <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.merge_list')}</span>
            </Button>
          </Show>
          <Show when={!isOwner()}>
            <Button size="sm" variant="outline" onClick={() => setLeaveOpen(true)}>
              <LogOut class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('lists.leave_list.action')}</span>
            </Button>
          </Show>
          <Show when={isOwner()}>
            <Button size="sm" variant="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('actions.delete')}</span>
            </Button>
          </Show>
        </div>
      </div>

      <EditListModal open={editOpen()} onOpenChange={setEditOpen} list={props.list} onSaved={props.onUpdated} />
      <EditListModal
        open={newChildOpen()}
        onOpenChange={setNewChildOpen}
        defaultParentId={props.list.id}
        onSaved={props.onUpdated}
      />
      <ShareListModal list={props.list} open={shareOpen()} onOpenChange={setShareOpen} onUpdated={props.onUpdated} />
      <ManageCollaboratorsModal
        listId={props.list.id}
        isOwner={isOwner()}
        open={collabOpen()}
        onOpenChange={setCollabOpen}
      />
      <MergeListModal
        sourceList={props.list}
        open={mergeOpen()}
        onOpenChange={setMergeOpen}
        onMerged={(targetId, deleted) => {
          if (deleted) {
            navigate(`/dashboard/lists/${targetId}`, { replace: true })
          } else {
            props.onUpdated?.()
          }
        }}
      />

      <ConfirmDialog
        open={deleteOpen()}
        onOpenChange={setDeleteOpen}
        destructive
        title={t('lists.delete_list.title')}
        description={t('lists.delete_list.confirm', {
          icon: props.list.icon,
          name: props.list.name,
        })}
        confirmLabel={t('actions.delete')}
        onConfirm={handleDelete}
      >
        <div class="mt-3 space-y-2 rounded-[var(--radius-md)] border border-border bg-surface-muted/40 p-3">
          <p class="text-xs text-text-muted">{t('lists.delete_list.description')}</p>
          <Checkbox
            label={t('lists.delete_list.delete_children')}
            checked={deleteChildren()}
            onChange={setDeleteChildren}
          />
          <p class="text-[11px] text-text-subtle">{t('lists.delete_list.delete_children_description')}</p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={leaveOpen()}
        onOpenChange={setLeaveOpen}
        destructive
        title={t('lists.leave_list.title')}
        description={t('lists.leave_list.confirm_message', {
          icon: props.list.icon,
          name: props.list.name,
        })}
        confirmLabel={t('lists.leave_list.action')}
        onConfirm={handleLeave}
      >
        <p class="mt-2 text-xs text-text-muted">{t('lists.leave_list.warning')}</p>
      </ConfirmDialog>
    </div>
  )
}
