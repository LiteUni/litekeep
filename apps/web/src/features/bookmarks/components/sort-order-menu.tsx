import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { ArrowDownUp } from '@lucide/solid'
import { Show } from 'solid-js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'

export interface SortOrderMenuProps {
  value: ZSortOrder
  onChange: (next: ZSortOrder) => void
  allowRelevance?: boolean
}

export function SortOrderMenu(props: SortOrderMenuProps): JSX.Element {
  const { t } = useTranslation()

  const currentLabel = () => {
    if (props.value === 'asc') {
      return t('actions.sort.oldest_first')
    }
    if (props.value === 'relevance') {
      return t('actions.sort.relevant_first')
    }
    return t('actions.sort.newest_first')
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('actions.sort.title')}
        class="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-xs font-medium text-text hover:bg-surface-hover transition-colors"
      >
        <ArrowDownUp class="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
        <span>{currentLabel()}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-48">
        <Show when={props.allowRelevance === true}>
          <DropdownMenuItem onClick={() => props.onChange('relevance')}>
            <span class="flex-1">{t('actions.sort.relevant_first')}</span>
            <Show when={props.value === 'relevance'}>
              <span class="text-xs text-accent">•</span>
            </Show>
          </DropdownMenuItem>
        </Show>
        <DropdownMenuItem onClick={() => props.onChange('desc')}>
          <span class="flex-1">{t('actions.sort.newest_first')}</span>
          <Show when={props.value === 'desc'}>
            <span class="text-xs text-accent">•</span>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => props.onChange('asc')}>
          <span class="flex-1">{t('actions.sort.oldest_first')}</span>
          <Show when={props.value === 'asc'}>
            <span class="text-xs text-accent">•</span>
          </Show>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
