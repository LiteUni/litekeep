import type { ParentProps } from 'solid-js'
import { createContext, createSignal, onSettled, useContext } from 'solid-js'
import * as z from 'zod/mini'

const themePreferenceSchema = z.enum(['system', 'light', 'dark'])
export type ThemePreference = z.infer<typeof themePreferenceSchema>

const extensionSettingsSchema = z.object({
  address: z.catch(z.string(), ''),
  apiKey: z.catch(z.string(), ''),
  apiKeyId: z.catch(z.string(), ''),
  customHeaders: z.catch(z.record(z.string(), z.string()), {}),
  theme: z.catch(themePreferenceSchema, 'system'),
  enableSingleFile: z.catch(z.boolean(), false),
  enableBadge: z.catch(z.boolean(), true),
})

export type ExtensionSettings = z.infer<typeof extensionSettingsSchema>

export const defaultSettings: ExtensionSettings = extensionSettingsSchema.parse({})

function parseStoredSettings(raw: unknown): ExtensionSettings {
  return extensionSettingsSchema.parse(typeof raw === 'object' && raw !== null ? raw : {})
}

/**
 * Loads validated extension settings from chrome.storage.sync
 */
export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.sync.get(Object.keys(defaultSettings))
  return parseStoredSettings(stored)
}

/**
 * Persists a partial settings update to chrome.storage.sync and returns merged settings
 */
export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await loadSettings()
  const next = parseStoredSettings({ ...current, ...patch })
  await chrome.storage.sync.set(next)
  return next
}

/**
 * Clears API key credentials while preserving the configured server address
 */
export async function clearCredentials(): Promise<ExtensionSettings> {
  return saveSettings({ apiKey: '', apiKeyId: '' })
}

interface SettingsContextValue {
  settings: () => ExtensionSettings
  loaded: () => boolean
  updateSettings: (patch: Partial<ExtensionSettings>) => Promise<ExtensionSettings>
  signOut: () => Promise<ExtensionSettings>
}

const SettingsContext = createContext<SettingsContextValue>()

/**
 * Provides reactive chrome.storage.sync settings to the popup and options UI
 */
export function SettingsProvider(props: ParentProps) {
  const [settings, setSettings] = createSignal<ExtensionSettings>({ ...defaultSettings })
  const [loaded, setLoaded] = createSignal(false)

  onSettled(() => {
    let active = true
    void loadSettings().then(initial => {
      if (active) {
        setSettings(initial)
        setLoaded(true)
      }
    })

    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName !== 'sync') return
      setSettings(prev => {
        const nextRecord: Record<string, unknown> = { ...prev }
        for (const [key, change] of Object.entries(changes)) {
          nextRecord[key] = change.newValue
        }
        return parseStoredSettings(nextRecord)
      })
    }

    chrome.storage.onChanged.addListener(onChanged)
    return () => {
      active = false
      chrome.storage.onChanged.removeListener(onChanged)
    }
  })

  const updateSettings = async (patch: Partial<ExtensionSettings>) => {
    const next = await saveSettings(patch)
    setSettings(next)
    return next
  }

  const signOut = async () => {
    const next = await clearCredentials()
    setSettings(next)
    return next
  }

  return <SettingsContext value={{ settings, loaded, updateSettings, signOut }}>{props.children}</SettingsContext>
}

/**
 * Accesses reactive extension settings and mutation helpers
 */
export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext)
}
