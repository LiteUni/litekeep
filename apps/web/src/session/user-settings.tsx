import type { ZUpdateUserSettingsInput } from '@/api'
import type { ReaderSettings } from '@liteuni/litekeep-shared/schemas/readers'
import type { ZUserSettings } from '@liteuni/litekeep-shared/schemas/users'
import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { READER_DEFAULTS } from '@liteuni/litekeep-shared/constants'
import { createContext, createMemo, useContext } from 'solid-js'
import { createMutation, createQuery, usersApi } from '@/api'
import { useAuthSession } from './auth-session'
import { localSettings } from './local-settings'

const DEFAULT_USER_SETTINGS: ZUserSettings = {
  bookmarkClickAction: 'expand_bookmark_preview',
  archiveDisplayBehaviour: 'show',
  timezone: 'UTC',
  backupsEnabled: false,
  backupsFrequency: 'daily',
  backupsRetentionDays: 30,
  readerFontSize: null,
  readerLineHeight: null,
  readerFontFamily: null,
  autoTaggingEnabled: null,
  autoSummarizationEnabled: null,
  tagStyle: 'as-generated',
  curatedTagIds: null,
  inferredTagLang: null,
}

export interface UserSettingsContextValue {
  settings: Accessor<ZUserSettings>
  readerSettings: Accessor<ReaderSettings>
  isLoading: Accessor<boolean>
  updateSettings: (patch: ZUpdateUserSettingsInput) => Promise<void>
  refetch: () => Promise<ZUserSettings | undefined>
}

const UserSettingsContext = createContext<UserSettingsContextValue>()

export function UserSettingsProvider(props: { children: JSX.Element }): JSX.Element {
  const { isAuthenticated } = useAuthSession()

  const query = createQuery({
    key: ['users', 'me', 'settings'] as const,
    enabled: isAuthenticated,
    fetcher: async () => usersApi.getSettings(),
  })

  const mutation = createMutation({
    mutationFn: async (patch: ZUpdateUserSettingsInput) => usersApi.updateSettings(patch),
    invalidateKeys: [['users', 'me', 'settings']],
  })

  const settings = createMemo<ZUserSettings>(() => ({
    ...DEFAULT_USER_SETTINGS,
    ...(query.data() ?? {}),
  }))

  const readerSettings = createMemo<ReaderSettings>(() => {
    const server = settings()
    const overrides = localSettings().readerOverrides
    return {
      fontSize: overrides.fontSize ?? server.readerFontSize ?? READER_DEFAULTS.fontSize,
      lineHeight: overrides.lineHeight ?? server.readerLineHeight ?? READER_DEFAULTS.lineHeight,
      fontFamily: overrides.fontFamily ?? server.readerFontFamily ?? READER_DEFAULTS.fontFamily,
    }
  })

  async function updateSettings(patch: ZUpdateUserSettingsInput): Promise<void> {
    query.setData(prev => ({
      ...DEFAULT_USER_SETTINGS,
      ...(prev ?? {}),
      ...patch,
    }))
    await mutation.mutateAsync(patch)
  }

  return (
    <UserSettingsContext
      value={{
        settings,
        readerSettings,
        isLoading: query.isLoading,
        updateSettings,
        refetch: query.refetch,
      }}
    >
      {props.children}
    </UserSettingsContext>
  )
}

export function useUserSettings(): UserSettingsContextValue {
  return useContext(UserSettingsContext)
}
