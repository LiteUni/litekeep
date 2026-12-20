import type { BookmarkLayoutMode } from '@/session'
import type { JSX } from '@solidjs/web'
import { Columns3, LayoutGrid, LayoutList, List, SlidersHorizontal } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button, Popover, PopoverContent, PopoverTrigger, Separator, Switch } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { localSettings, updateLocalSettings } from '@/session'

const layoutOptions: {
  id: BookmarkLayoutMode
  labelKey: string
  icon: typeof LayoutGrid
}[] = [
  { id: 'masonry', labelKey: 'layouts.masonry', icon: Columns3 },
  { id: 'grid', labelKey: 'layouts.grid', icon: LayoutGrid },
  { id: 'list', labelKey: 'layouts.list', icon: LayoutList },
  { id: 'compact', labelKey: 'layouts.compact', icon: List },
]

const columnChoices = [1, 2, 3, 4, 5]

export function ViewOptionsMenu(props: { allowNewItemToggle?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const settings = () => localSettings()

  return (
    <Popover>
      <PopoverTrigger
        aria-label={t('view_options.title')}
        class="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-xs font-medium text-text hover:bg-surface-hover transition-colors"
      >
        <SlidersHorizontal class="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
        <span class="hidden sm:inline">{t('view_options.title')}</span>
      </PopoverTrigger>

      <PopoverContent align="end" class="w-72 space-y-4 p-4">
        <div class="space-y-2">
          <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('view_options.layout')}</p>
          <div class="grid grid-cols-2 gap-1.5">
            <For each={layoutOptions}>
              {option => {
                const Icon = option.icon
                const active = () => settings().gridLayout === option.id
                return (
                  <button
                    type="button"
                    aria-pressed={active() ? 'true' : 'false'}
                    onClick={() => updateLocalSettings({ gridLayout: option.id })}
                    class={cn(
                      'flex items-center gap-2 rounded-[var(--radius-md)] border px-2.5 py-1.5 text-xs font-medium transition-colors',
                      active()
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-text-muted hover:bg-surface-hover hover:text-text',
                    )}
                  >
                    <Icon class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t(option.labelKey)}</span>
                  </button>
                )
              }}
            </For>
          </div>
        </div>

        <Show when={settings().gridLayout === 'masonry' || settings().gridLayout === 'grid'}>
          <div class="space-y-2">
            <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('view_options.columns')}</p>
            <div class="grid grid-cols-5 gap-1">
              <For each={columnChoices}>
                {cols => (
                  <Button
                    size="xs"
                    variant={settings().gridColumns === cols ? 'primary' : 'outline'}
                    onClick={() => updateLocalSettings({ gridColumns: cols })}
                  >
                    {cols}
                  </Button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Separator />

        <div class="space-y-2">
          <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('view_options.image_options')}</p>
          <div class="grid grid-cols-2 gap-1.5">
            <Button
              size="xs"
              variant={settings().imageFit === 'cover' ? 'primary' : 'outline'}
              onClick={() => updateLocalSettings({ imageFit: 'cover' })}
            >
              {t('view_options.image_fit_cover')}
            </Button>
            <Button
              size="xs"
              variant={settings().imageFit === 'contain' ? 'primary' : 'outline'}
              onClick={() => updateLocalSettings({ imageFit: 'contain' })}
            >
              {t('view_options.image_fit_contain')}
            </Button>
          </div>
        </div>

        <Separator />

        <div class="space-y-3">
          <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {t('view_options.display_options')}
          </p>
          <Switch
            label={t('view_options.show_title')}
            checked={settings().showTitle}
            onChange={checked => updateLocalSettings({ showTitle: checked })}
          />
          <Switch
            label={t('view_options.show_tags')}
            checked={settings().showTags}
            onChange={checked => updateLocalSettings({ showTags: checked })}
          />
          <Switch
            label={t('view_options.show_note_previews')}
            checked={settings().showNotes}
            onChange={checked => updateLocalSettings({ showNotes: checked })}
          />
          <Show when={props.allowNewItemToggle === true}>
            <Switch
              label={t('view_options.show_new_item_card')}
              checked={settings().showNewItemCard}
              onChange={checked => updateLocalSettings({ showNewItemCard: checked })}
            />
          </Show>
        </div>
      </PopoverContent>
    </Popover>
  )
}
