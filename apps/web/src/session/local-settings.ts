import type { ReaderSettingsPartial } from '@liteuni/litekeep-shared/schemas/readers'
import { createSignal } from 'solid-js'

export type BookmarkLayoutMode = 'masonry' | 'grid' | 'list' | 'compact'
export type BookmarkImageFit = 'cover' | 'contain'

export interface LocalSettings {
  gridLayout: BookmarkLayoutMode
  gridColumns: number
  imageFit: BookmarkImageFit
  showNotes: boolean
  showTags: boolean
  showTitle: boolean
  showNewItemCard: boolean
  sidebarCollapsed: boolean
  readerOverrides: ReaderSettingsPartial
  seenReleaseVersion: string | null
}

const STORAGE_KEY = 'litekeep.localSettings'

const DEFAULT_LOCAL_SETTINGS: LocalSettings = {
  gridLayout: 'masonry',
  gridColumns: 3,
  imageFit: 'cover',
  showNotes: true,
  showTags: true,
  showTitle: true,
  showNewItemCard: false,
  sidebarCollapsed: false,
  readerOverrides: {},
  seenReleaseVersion: null,
}

function readInitialLocalSettings(): LocalSettings {
  if (typeof window === 'undefined') {
    return DEFAULT_LOCAL_SETTINGS
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null || raw.length === 0) {
      return DEFAULT_LOCAL_SETTINGS
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return DEFAULT_LOCAL_SETTINGS
    }
    return {
      ...DEFAULT_LOCAL_SETTINGS,
      ...(parsed as Partial<LocalSettings>),
      readerOverrides: {
        ...((parsed as Partial<LocalSettings>).readerOverrides ?? {}),
      },
    }
  } catch {
    return DEFAULT_LOCAL_SETTINGS
  }
}

const [localSettingsSignal, setLocalSettingsSignal] = createSignal<LocalSettings>(readInitialLocalSettings())

function persistLocalSettings(next: LocalSettings): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or disabled storage errors
  }
}

export function localSettings(): LocalSettings {
  return localSettingsSignal()
}

export function updateLocalSettings(patch: Partial<LocalSettings>): void {
  setLocalSettingsSignal(prev => {
    const next: LocalSettings = {
      ...prev,
      ...patch,
      readerOverrides: patch.readerOverrides ?? prev.readerOverrides,
    }
    persistLocalSettings(next)
    return next
  })
}

export function updateReaderOverrides(patch: ReaderSettingsPartial): void {
  setLocalSettingsSignal(prev => {
    const next: LocalSettings = {
      ...prev,
      readerOverrides: {
        ...prev.readerOverrides,
        ...patch,
      },
    }
    persistLocalSettings(next)
    return next
  })
}

export function clearReaderOverrides(): void {
  updateLocalSettings({ readerOverrides: {} })
}
