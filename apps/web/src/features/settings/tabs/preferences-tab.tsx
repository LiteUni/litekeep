import type { ZUpdateUserSettingsInput } from '@/api'
import type { ThemeMode } from '@/session'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal } from 'solid-js'
import { Select, pushToast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useTheme, useUserSettings } from '@/session'
import { SettingsRow, SettingsSection, showErrorToast } from '../components/settings-section'

const fallbackTimezones = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Shanghai',
]

function listAvailableTimezones(): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function') {
    try {
      const zones = Intl.supportedValuesOf('timeZone')
      return zones.includes('UTC') ? zones : ['UTC', ...zones]
    } catch {
      return fallbackTimezones
    }
  }
  return fallbackTimezones
}

/**
 * Appearance, bookmark behavior, language, and timezone preferences tab
 */
export function PreferencesTab(): JSX.Element {
  const { t, locale, setLocale } = useTranslation()
  const { mode, setMode } = useTheme()
  const { settings, updateSettings } = useUserSettings()
  const [savingKey, setSavingKey] = createSignal<string | null>(null)

  const timezoneOptions = createMemo(() => {
    const zones = listAvailableTimezones()
    const current = settings().timezone
    const allZones = current.length > 0 && !zones.includes(current) ? [current, ...zones] : zones
    return allZones.map(tz => ({
      value: tz,
      label: tz,
    }))
  })

  async function savePatch(field: string, patch: ZUpdateUserSettingsInput): Promise<void> {
    setSavingKey(field)
    try {
      await updateSettings(patch)
      pushToast({ title: t('settings.info.user_settings.user_settings_updated'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.save_failed'), error)
    } finally {
      setSavingKey(null)
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection title={t('settings.preferences.title')} description={t('settings.preferences.description')}>
        <SettingsRow
          label={t('settings.preferences.appearance')}
          description={t('settings.preferences.appearance_description')}
        >
          <Select
            aria-label={t('settings.preferences.appearance')}
            value={mode()}
            options={[
              { value: 'system', label: t('shell.theme_system') },
              { value: 'light', label: t('shell.theme_light') },
              { value: 'dark', label: t('shell.theme_dark') },
            ]}
            onChange={event => setMode(event.currentTarget.value as ThemeMode)}
            class="min-w-44"
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.info.interface_lang')}
          description={t('settings.preferences.language_description')}
        >
          <Select
            aria-label={t('settings.info.interface_lang')}
            value={locale()}
            options={[{ value: 'en', label: 'English' }]}
            onChange={event => setLocale(event.currentTarget.value)}
            class="min-w-44"
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.info.user_settings.bookmark_click_action.title')}
          description={t('settings.preferences.bookmark_click_description')}
        >
          <Select
            aria-label={t('settings.info.user_settings.bookmark_click_action.title')}
            value={settings().bookmarkClickAction}
            disabled={savingKey() === 'bookmarkClickAction'}
            options={[
              {
                value: 'open_original_link',
                label: t('settings.info.user_settings.bookmark_click_action.open_external_url'),
              },
              {
                value: 'expand_bookmark_preview',
                label: t('settings.info.user_settings.bookmark_click_action.open_bookmark_details'),
              },
            ]}
            onChange={event =>
              void savePatch('bookmarkClickAction', {
                bookmarkClickAction: event.currentTarget.value as ZUpdateUserSettingsInput['bookmarkClickAction'],
              })
            }
            class="min-w-52"
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.info.user_settings.archive_display_behaviour.title')}
          description={t('settings.preferences.archived_description')}
        >
          <Select
            aria-label={t('settings.info.user_settings.archive_display_behaviour.title')}
            value={settings().archiveDisplayBehaviour}
            disabled={savingKey() === 'archiveDisplayBehaviour'}
            options={[
              {
                value: 'show',
                label: t('settings.info.user_settings.archive_display_behaviour.show'),
              },
              {
                value: 'hide',
                label: t('settings.info.user_settings.archive_display_behaviour.hide'),
              },
            ]}
            onChange={event =>
              void savePatch('archiveDisplayBehaviour', {
                archiveDisplayBehaviour: event.currentTarget
                  .value as ZUpdateUserSettingsInput['archiveDisplayBehaviour'],
              })
            }
            class="min-w-44"
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.preferences.timezone')}
          description={t('settings.preferences.timezone_description')}
        >
          <Select
            aria-label={t('settings.preferences.timezone')}
            value={settings().timezone}
            disabled={savingKey() === 'timezone'}
            options={timezoneOptions()}
            onChange={event => void savePatch('timezone', { timezone: event.currentTarget.value })}
            class="min-w-52"
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  )
}
