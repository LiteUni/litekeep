import type { TagSummary } from '@/api'
import type { JSX } from '@solidjs/web'
import { GitMerge, MoreHorizontal, Pencil, Sparkles, Trash2 } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import {
  Badge,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { A } from '@/router'

export interface TagPillProps {
  tag: TagSummary
  selectionMode?: boolean
  selected?: boolean
  onToggleSelect?: (tagId: string) => void
  onRename?: (tag: TagSummary) => void
  onMerge?: (tag: TagSummary) => void
  onDelete?: (tag: TagSummary) => void
  onDropMerge?: (sourceTagId: string, targetTagId: string) => void
}

export function TagPill(props: TagPillProps): JSX.Element {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = createSignal(false)

  const aiCount = () => props.tag.numBookmarksByAttachedType?.ai ?? 0
  const humanCount = () => props.tag.numBookmarksByAttachedType?.human ?? 0
  const total = () => props.tag.numBookmarks ?? aiCount() + humanCount()

  return (
    <div
      draggable={props.selectionMode !== true ? 'true' : 'false'}
      onDragStart={event => {
        if (!event.dataTransfer) {
          return
        }
        event.dataTransfer.setData('text/tag-id', props.tag.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={event => {
        event.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={event => {
        event.preventDefault()
        setDragOver(false)
        const sourceId = event.dataTransfer?.getData('text/tag-id')
        if (sourceId !== undefined && sourceId.length > 0 && sourceId !== props.tag.id) {
          props.onDropMerge?.(sourceId, props.tag.id)
        }
      }}
      class={cn(
        'inline-flex items-center gap-1.5 rounded-full border bg-surface px-3 py-1.5 text-sm shadow-2xs transition-colors',
        dragOver()
          ? 'border-accent bg-accent-soft/70 ring-2 ring-accent/30'
          : props.selected === true
            ? 'border-accent bg-accent-soft/30'
            : 'border-border hover:border-border-strong',
      )}
    >
      <Show when={props.selectionMode === true}>
        <Checkbox
          checked={props.selected}
          onChange={() => props.onToggleSelect?.(props.tag.id)}
          aria-label={props.tag.name}
        />
      </Show>

      <Show when={aiCount() > 0 && humanCount() === 0}>
        <Sparkles class="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
      </Show>

      <A
        href={`/dashboard/tags/${props.tag.id}`}
        class="max-w-44 truncate font-medium text-text hover:text-accent hover:underline"
      >
        #{props.tag.name}
      </A>

      <Badge variant="secondary" class="tabular-nums text-[11px] px-1.5 py-0">
        {total()}
      </Badge>

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t('common.actions_for', { name: props.tag.name })}
          class="inline-flex h-5 w-5 items-center justify-center rounded-full text-text-muted hover:bg-surface-hover hover:text-text"
        >
          <MoreHorizontal class="h-3.5 w-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-44">
          <DropdownMenuItem onClick={() => props.onRename?.(props.tag)}>
            <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.rename')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => props.onMerge?.(props.tag)}>
            <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.merge')}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onClick={() => props.onDelete?.(props.tag)}>
            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.delete')}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
