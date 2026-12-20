import type { ZReaderFontFamily } from '@liteuni/litekeep-shared/schemas/users'
import type { JSX } from '@solidjs/web'
import { formatFontSize, formatLineHeight, READER_SETTING_CONSTRAINTS } from '@liteuni/litekeep-shared/constants'
import { Minus, Plus, RotateCcw, Type } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger, Separator } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { clearReaderOverrides, localSettings, updateReaderOverrides, useUserSettings } from '@/session'

const fontOptions: { value: ZReaderFontFamily; labelKey: string }[] = [
  { value: 'serif', labelKey: 'settings.info.reader_settings.serif' },
  { value: 'sans', labelKey: 'settings.info.reader_settings.sans' },
  { value: 'mono', labelKey: 'settings.info.reader_settings.mono' },
]

export function ReaderSettingsPopover(): JSX.Element {
  const { t } = useTranslation()
  const { readerSettings, updateSettings } = useUserSettings()

  const current = () => readerSettings()
  const hasDeviceOverrides = () => Object.keys(localSettings().readerOverrides).length > 0

  function stepFontSize(delta: number): void {
    const next = Math.min(
      READER_SETTING_CONSTRAINTS.fontSize.max,
      Math.max(READER_SETTING_CONSTRAINTS.fontSize.min, current().fontSize + delta),
    )
    updateReaderOverrides({ fontSize: next })
  }

  function stepLineHeight(delta: number): void {
    const raw = current().lineHeight + delta
    const clamped = Math.min(
      READER_SETTING_CONSTRAINTS.lineHeight.max,
      Math.max(READER_SETTING_CONSTRAINTS.lineHeight.min, Number(raw.toFixed(1))),
    )
    updateReaderOverrides({ lineHeight: clamped })
  }

  async function saveEverywhere(): Promise<void> {
    const active = current()
    await updateSettings({
      readerFontSize: active.fontSize,
      readerLineHeight: active.lineHeight,
      readerFontFamily: active.fontFamily,
    })
    clearReaderOverrides()
  }

  return (
    <Popover>
      <PopoverTrigger
        aria-label={t('preview.reading_settings')}
        class="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-2.5 text-xs font-medium text-text hover:bg-surface-hover transition-colors"
      >
        <Type class="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
        <span class="hidden sm:inline">{t('preview.reading_settings')}</span>
      </PopoverTrigger>

      <PopoverContent align="end" class="w-72 space-y-4 p-4">
        <div class="space-y-2">
          <p class="text-xs font-semibold uppercase tracking-wide text-text-muted">
            {t('settings.info.reader_settings.font_family')}
          </p>
          <div class="grid grid-cols-3 gap-1.5">
            <For each={fontOptions}>
              {item => (
                <Button
                  size="xs"
                  variant={current().fontFamily === item.value ? 'primary' : 'outline'}
                  onClick={() => updateReaderOverrides({ fontFamily: item.value })}
                >
                  {t(item.labelKey)}
                </Button>
              )}
            </For>
          </div>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-text">{t('settings.info.reader_settings.font_size')}</span>
            <span class="tabular-nums text-text-muted">{formatFontSize(current().fontSize)}</span>
          </div>
          <div class="flex items-center gap-2">
            <IconButton
              size="xs"
              variant="outline"
              label={t('settings.info.reader_settings.decrease_font_size')}
              disabled={current().fontSize <= READER_SETTING_CONSTRAINTS.fontSize.min}
              onClick={() => stepFontSize(-READER_SETTING_CONSTRAINTS.fontSize.step)}
            >
              <Minus class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
              <div
                class="h-full bg-accent transition-[width]"
                style={{
                  width: `${
                    ((current().fontSize - READER_SETTING_CONSTRAINTS.fontSize.min) /
                      (READER_SETTING_CONSTRAINTS.fontSize.max - READER_SETTING_CONSTRAINTS.fontSize.min)) *
                    100
                  }%`,
                }}
              />
            </div>
            <IconButton
              size="xs"
              variant="outline"
              label={t('settings.info.reader_settings.increase_font_size')}
              disabled={current().fontSize >= READER_SETTING_CONSTRAINTS.fontSize.max}
              onClick={() => stepFontSize(READER_SETTING_CONSTRAINTS.fontSize.step)}
            >
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-text">{t('settings.info.reader_settings.line_height')}</span>
            <span class="tabular-nums text-text-muted">{formatLineHeight(current().lineHeight)}</span>
          </div>
          <div class="flex items-center gap-2">
            <IconButton
              size="xs"
              variant="outline"
              label={t('settings.info.reader_settings.decrease_line_height')}
              disabled={current().lineHeight <= READER_SETTING_CONSTRAINTS.lineHeight.min}
              onClick={() => stepLineHeight(-READER_SETTING_CONSTRAINTS.lineHeight.step)}
            >
              <Minus class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
              <div
                class="h-full bg-accent transition-[width]"
                style={{
                  width: `${
                    ((current().lineHeight - READER_SETTING_CONSTRAINTS.lineHeight.min) /
                      (READER_SETTING_CONSTRAINTS.lineHeight.max - READER_SETTING_CONSTRAINTS.lineHeight.min)) *
                    100
                  }%`,
                }}
              />
            </div>
            <IconButton
              size="xs"
              variant="outline"
              label={t('settings.info.reader_settings.increase_line_height')}
              disabled={current().lineHeight >= READER_SETTING_CONSTRAINTS.lineHeight.max}
              onClick={() => stepLineHeight(READER_SETTING_CONSTRAINTS.lineHeight.step)}
            >
              <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        <Separator />

        <div class="flex flex-col gap-2">
          <Button size="xs" variant="secondary" fullWidth onClick={() => void saveEverywhere()}>
            {t('settings.info.reader_settings.save_to_all_devices')}
          </Button>
          <Show when={hasDeviceOverrides()}>
            <Button size="xs" variant="ghost" fullWidth onClick={clearReaderOverrides}>
              <RotateCcw class="h-3 w-3" aria-hidden="true" />
              <span>{t('settings.info.reader_settings.clear_local_overrides')}</span>
            </Button>
          </Show>
        </div>
      </PopoverContent>
    </Popover>
  )
}
