import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { JSX } from '@solidjs/web'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search/query-parser'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { createQuery, invalidateQueries, listsApi } from '@/api'
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  toast,
} from '@/components/ui'
import { showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { collectDescendantIds, defaultListIcons } from './lists-tree'
import { SmartListQueryBuilder } from './smart-list-query-builder'

export interface EditListModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  list?: ZBookmarkList | null
  defaultParentId?: string | null
  initialType?: 'manual' | 'smart'
  initialQuery?: string
  onSaved?: (list: ZBookmarkList) => void
}

export function EditListModal(props: EditListModalProps): JSX.Element {
  const { t } = useTranslation()
  const isEditing = () => props.list !== undefined && props.list !== null

  const [name, setName] = createSignal('')
  const [icon, setIcon] = createSignal('📁')
  const [description, setDescription] = createSignal('')
  const [parentId, setParentId] = createSignal('')
  const [listType, setListType] = createSignal<'manual' | 'smart'>('manual')
  const [query, setQuery] = createSignal('')
  const [errorText, setErrorText] = createSignal<string | null>(null)
  const [saving, setSaving] = createSignal(false)
  const [iconOpen, setIconOpen] = createSignal(false)

  const allListsQuery = createQuery({
    key: ['lists'] as const,
    enabled: () => props.open,
    fetcher: async () => listsApi.list(),
  })

  createEffect(
    () => ({
      open: props.open,
      list: props.list,
      parent: props.defaultParentId,
      initType: props.initialType,
      initQuery: props.initialQuery,
    }),
    ({ open, list, parent, initType, initQuery }) => {
      if (!open) {
        return
      }
      setErrorText(null)
      if (list) {
        setName(list.name)
        setIcon(list.icon)
        setDescription(list.description ?? '')
        setParentId(list.parentId ?? '')
        setListType(list.type)
        setQuery(list.query ?? '')
      } else {
        setName('')
        setIcon(initType === 'smart' ? '✨' : '📁')
        setDescription('')
        setParentId(parent ?? '')
        setListType(initType ?? 'manual')
        setQuery(initQuery ?? '')
      }
    },
  )

  const parentOptions = createMemo(() => {
    const lists = allListsQuery.data()?.lists ?? []
    const blocked = props.list ? collectDescendantIds(lists, props.list.id) : new Set<string>()
    return [
      { value: '', label: t('lists.no_parent') },
      ...lists
        .filter(item => !blocked.has(item.id) && item.userRole !== 'viewer')
        .map(item => ({ value: item.id, label: `${item.icon} ${item.name}` })),
    ]
  })

  function validateForm(): string | null {
    if (name().trim().length === 0) {
      return t('form_errors.required')
    }
    if (listType() !== 'smart') {
      return null
    }
    const trimmedQuery = query().trim()
    if (trimmedQuery.length === 0) {
      return t('lists.query_required')
    }
    const parsed = parseSearchQuery(trimmedQuery)
    if (parsed.result !== 'full') {
      return t('lists.query_invalid', { text: parsed.text })
    }
    if (parsed.text.trim().length > 0) {
      return t('lists.query_plain_text', { text: parsed.text })
    }
    return null
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const validationError = validateForm()
    if (validationError !== null) {
      setErrorText(validationError)
      return
    }
    const trimmedName = name().trim()
    setErrorText(null)
    setSaving(true)
    try {
      const saved = isEditing()
        ? await listsApi.update(props.list!.id, {
            name: trimmedName,
            icon: icon().trim() || '📁',
            description: description().trim() || null,
            parentId: parentId().length > 0 ? parentId() : null,
            ...(listType() === 'smart' ? { query: query().trim() } : {}),
          })
        : await listsApi.create({
            name: trimmedName,
            icon: icon().trim() || '📁',
            description: description().trim() || undefined,
            parentId: parentId().length > 0 ? parentId() : null,
            type: listType(),
            query: listType() === 'smart' ? query().trim() : undefined,
          })

      toast.success(isEditing() ? t('toasts.lists.updated') : t('toasts.lists.created'))
      invalidateQueries(['lists'])
      props.onOpenChange(false)
      props.onSaved?.(saved)
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing() ? t('lists.edit_list') : t('lists.new_list')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={event => void handleSubmit(event)} class="mt-4 space-y-4">
          <div class="flex items-end gap-2">
            <div class="space-y-1">
              <span class="block text-xs font-medium text-text-muted">{t('lists.icon_label')}</span>
              <Popover open={iconOpen()} onOpenChange={setIconOpen}>
                <PopoverTrigger
                  aria-label={t('lists.choose_icon')}
                  class="flex h-9 w-12 items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-lg hover:bg-surface-hover"
                >
                  {icon()}
                </PopoverTrigger>
                <PopoverContent align="start" class="w-56 p-2.5">
                  <div class="grid grid-cols-4 gap-1.5">
                    <For each={defaultListIcons}>
                      {emoji => (
                        <button
                          type="button"
                          onClick={() => {
                            setIcon(emoji)
                            setIconOpen(false)
                          }}
                          class="flex h-9 items-center justify-center rounded-[var(--radius-sm)] text-lg hover:bg-surface-hover"
                        >
                          {emoji}
                        </button>
                      )}
                    </For>
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            <div class="min-w-0 flex-1 space-y-1">
              <label for="list-name-input" class="block text-sm font-medium text-text">
                {t('lists.list_name')}
              </label>
              <input
                id="list-name-input"
                type="text"
                value={name()}
                placeholder={t('lists.name_placeholder')}
                onInput={event => setName(event.currentTarget.value)}
                class="lk-field-input h-9 w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div class="space-y-1">
            <label for="list-desc-input" class="block text-sm font-medium text-text">
              {t('lists.description')}
            </label>
            <textarea
              id="list-desc-input"
              rows={2}
              value={description()}
              onInput={event => setDescription(event.currentTarget.value)}
              class="lk-field-input w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>

          <Select
            label={t('lists.parent_list')}
            value={parentId()}
            onChange={event => setParentId(event.currentTarget.value)}
            options={parentOptions()}
          />

          <Show when={!isEditing()}>
            <div class="space-y-1.5">
              <span class="block text-sm font-medium text-text">{t('lists.list_type')}</span>
              <div class="grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant={listType() === 'manual' ? 'primary' : 'outline'}
                  onClick={() => setListType('manual')}
                >
                  {t('lists.manual_list')}
                </Button>
                <Button
                  size="sm"
                  variant={listType() === 'smart' ? 'primary' : 'outline'}
                  onClick={() => setListType('smart')}
                >
                  {t('lists.smart_list')}
                </Button>
              </div>
            </div>
          </Show>

          <Show when={listType() === 'smart'}>
            <SmartListQueryBuilder query={query()} onChange={setQuery} />
          </Show>

          <Show when={errorText()}>
            {err => (
              <p role="alert" class="text-xs font-medium text-danger">
                {err()}
              </p>
            )}
          </Show>

          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={saving()}>
              {isEditing() ? t('actions.save') : t('lists.create_list')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
