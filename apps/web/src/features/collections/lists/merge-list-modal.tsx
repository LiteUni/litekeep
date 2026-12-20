import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { JSX } from '@solidjs/web'
import { createEffect, createMemo, createSignal } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import {
  Button,
  Checkbox,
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

export function MergeListModal(props: {
  sourceList: ZBookmarkList
  open: boolean
  onOpenChange: (open: boolean) => void
  onMerged?: (targetListId: string, deletedSource: boolean) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [targetId, setTargetId] = createSignal('')
  const [deleteSource, setDeleteSource] = createSignal(true)
  const [merging, setMerging] = createSignal(false)

  const listsQuery = createQuery({
    key: ['lists'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.list(),
  })

  const destinations = createMemo(() =>
    (listsQuery.data()?.lists ?? []).filter(
      item => item.id !== props.sourceList.id && item.type === 'manual' && item.userRole !== 'viewer',
    ),
  )

  createEffect(
    () => ({ open: props.open, items: destinations() }),
    ({ open, items }) => {
      if (open && targetId().length === 0 && items.length > 0) {
        setTargetId(items[0].id)
      }
    },
  )

  async function handleMerge(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (targetId().length === 0 || merging()) {
      return
    }
    setMerging(true)
    try {
      await listsApi.merge({
        sourceId: props.sourceList.id,
        targetId: targetId(),
        deleteSourceAfterMerge: deleteSource(),
      })
      toast.success(t('toasts.lists.merged'))
      invalidateQueries(['lists'])
      invalidateQueries(['bookmarks'])
      props.onOpenChange(false)
      props.onMerged?.(targetId(), deleteSource())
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
          <DialogTitle>{t('lists.merge_list')}</DialogTitle>
          <DialogDescription>
            {t('lists.move_from', { list: `${props.sourceList.icon} ${props.sourceList.name}` })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={event => void handleMerge(event)} class="mt-4 space-y-4">
          <Select
            label={t('lists.destination_list')}
            value={targetId()}
            placeholder={t('lists.no_destination')}
            onChange={event => setTargetId(event.currentTarget.value)}
            options={destinations().map(item => ({
              value: item.id,
              label: `${item.icon} ${item.name}`,
            }))}
          />

          <Checkbox label={t('lists.delete_after_merge')} checked={deleteSource()} onChange={setDeleteSource} />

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
