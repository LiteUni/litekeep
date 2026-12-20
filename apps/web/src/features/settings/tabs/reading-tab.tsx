import type { ReaderSettings } from '@liteuni/litekeep-shared/schemas/readers'
import type { JSX } from '@solidjs/web'
import {
  READER_DEFAULTS,
  READER_FONT_FAMILIES,
  READER_SETTING_CONSTRAINTS,
  formatFontSize,
  formatLineHeight,
} from '@liteuni/litekeep-shared/constants'
import { createEffect, createSignal } from 'solid-js'
import { ActionButton, Button, Select, pushToast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { clearReaderOverrides, updateReaderOverrides, useUserSettings } from '@/session'
import { SettingsRow, SettingsSection, showErrorToast } from '../components/settings-section'

type ReaderFontFamily = ReaderSettings['fontFamily']
const readerFontFamilyKeys = Object.keys(READER_FONT_FAMILIES) as ReaderFontFamily[]

const previewFontMap: Record<ReaderFontFamily, string> = {
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  sans: 'Inter, ui-sans-serif, system-ui, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, monospace',
}

/**
 * Typography settings supporting synced account defaults and local device overrides
 */
export function ReadingTab(): JSX.Element {
  const { t } = useTranslation()
  const { readerSettings, updateSettings } = useUserSettings()

  const [fontFamily, setFontFamily] = createSignal<ReaderFontFamily>(READER_DEFAULTS.fontFamily)
  const [fontSize, setFontSize] = createSignal<number>(READER_DEFAULTS.fontSize)
  const [lineHeight, setLineHeight] = createSignal<number>(READER_DEFAULTS.lineHeight)

  createEffect(readerSettings, effective => {
    setFontFamily(effective.fontFamily)
    setFontSize(effective.fontSize)
    setLineHeight(effective.lineHeight)
  })

  const fontLabelMap: Record<ReaderFontFamily, () => string> = {
    serif: () => t('settings.info.reader_settings.serif'),
    sans: () => t('settings.info.reader_settings.sans'),
    mono: () => t('settings.info.reader_settings.mono'),
  }

  async function handleSaveAccountDefaults(): Promise<void> {
    try {
      await updateSettings({
        readerFontFamily: fontFamily(),
        readerFontSize: fontSize(),
        readerLineHeight: lineHeight(),
      })
      pushToast({ title: t('settings.info.reader_settings.saved_everywhere_hint'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    }
  }

  function handleSaveDeviceOnly(): void {
    updateReaderOverrides({
      fontFamily: fontFamily(),
      fontSize: fontSize(),
      lineHeight: lineHeight(),
    })
    pushToast({ title: t('settings.info.reader_settings.saved_with_device_hint'), variant: 'success' })
  }

  async function handleClearAccountDefaults(): Promise<void> {
    try {
      await updateSettings({
        readerFontFamily: null,
        readerFontSize: null,
        readerLineHeight: null,
      })
      clearReaderOverrides()
      pushToast({ title: t('settings.info.reader_settings.defaults_cleared'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.info.reader_settings.title')}
        description={t('settings.info.reader_settings.description')}
      >
        <SettingsRow label={t('settings.info.reader_settings.font_family')}>
          <Select
            aria-label={t('settings.info.reader_settings.font_family')}
            value={fontFamily()}
            options={readerFontFamilyKeys.map(family => ({
              value: family,
              label: fontLabelMap[family](),
            }))}
            onChange={event => setFontFamily(event.currentTarget.value as ReaderFontFamily)}
            class="min-w-44"
          />
        </SettingsRow>

        <SettingsRow label={t('settings.info.reader_settings.font_size')} description={formatFontSize(fontSize())}>
          <div class="flex items-center gap-3">
            <input
              type="range"
              aria-label={t('settings.info.reader_settings.font_size')}
              min={READER_SETTING_CONSTRAINTS.fontSize.min}
              max={READER_SETTING_CONSTRAINTS.fontSize.max}
              step={READER_SETTING_CONSTRAINTS.fontSize.step}
              value={fontSize()}
              onInput={event => setFontSize(Number(event.currentTarget.value))}
              class="w-40 accent-accent"
            />
            <span class="w-12 text-end text-xs font-medium tabular-nums text-text-muted">
              {formatFontSize(fontSize())}
            </span>
          </div>
        </SettingsRow>

        <SettingsRow
          label={t('settings.info.reader_settings.line_height')}
          description={formatLineHeight(lineHeight())}
        >
          <div class="flex items-center gap-3">
            <input
              type="range"
              aria-label={t('settings.info.reader_settings.line_height')}
              min={READER_SETTING_CONSTRAINTS.lineHeight.min}
              max={READER_SETTING_CONSTRAINTS.lineHeight.max}
              step={READER_SETTING_CONSTRAINTS.lineHeight.step}
              value={lineHeight()}
              onInput={event => setLineHeight(Number(event.currentTarget.value))}
              class="w-40 accent-accent"
            />
            <span class="w-12 text-end text-xs font-medium tabular-nums text-text-muted">
              {formatLineHeight(lineHeight())}
            </span>
          </div>
        </SettingsRow>

        <div class="rounded-[var(--radius-lg)] border border-border bg-bg p-5">
          <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-text-subtle">
            {t('settings.info.reader_settings.preview')}
          </p>
          <p
            style={{
              'font-family': previewFontMap[fontFamily()],
              'font-size': formatFontSize(fontSize()),
              'line-height': String(lineHeight()),
            }}
            class="text-text"
          >
            {t('settings.info.reader_settings.preview_text')}
          </p>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <div class="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleSaveDeviceOnly}>
              {t('settings.info.reader_settings.save_to_device')}
            </Button>
            <ActionButton variant="ghost" size="sm" onClick={handleClearAccountDefaults}>
              {t('settings.info.reader_settings.clear_defaults')}
            </ActionButton>
          </div>
          <ActionButton onClick={handleSaveAccountDefaults}>
            {t('settings.info.reader_settings.save_to_all_devices')}
          </ActionButton>
        </div>
      </SettingsSection>
    </div>
  )
}
