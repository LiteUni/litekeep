import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createEffect, createSignal, onSettled, useContext } from 'solid-js'

export type ThemeMode = 'light' | 'dark' | 'system'
type ResolvedTheme = 'light' | 'dark'

export interface ThemeContextValue {
  mode: Accessor<ThemeMode>
  resolved: Accessor<ResolvedTheme>
  setMode: (next: ThemeMode) => void
  cycleMode: () => void
}

const STORAGE_KEY = 'litekeep.theme'
const LIGHT_META_COLOR = '#fafafa'
const DARK_META_COLOR = '#0b0d11'

const ThemeContext = createContext<ThemeContextValue>()

function readStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') {
    return 'system'
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
  return 'system'
}

function readSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function applyThemeToDocument(mode: ThemeMode, resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') {
    return
  }
  const dark = resolved === 'dark'
  document.documentElement.classList.toggle('dark', dark)

  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]')
  if (colorSchemeMeta) {
    colorSchemeMeta.setAttribute('content', mode === 'system' ? 'light dark' : mode)
  }

  const themeColorMeta = document.querySelector('meta[name="theme-color"]')
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', dark ? DARK_META_COLOR : LIGHT_META_COLOR)
  }
}

export function ThemeProvider(props: { children: JSX.Element }): JSX.Element {
  const [mode, setModeSignal] = createSignal<ThemeMode>(readStoredTheme())
  const [systemDark, setSystemDark] = createSignal<boolean>(readSystemDark())

  const resolved = (): ResolvedTheme => {
    const current = mode()
    if (current === 'system') {
      return systemDark() ? 'dark' : 'light'
    }
    return current
  }

  onSettled(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    setSystemDark(mq.matches)
    function onChange(event: MediaQueryListEvent): void {
      setSystemDark(event.matches)
    }
    mq.addEventListener('change', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
    }
  })

  createEffect(
    () => ({ mode: mode(), resolved: resolved() }),
    next => {
      applyThemeToDocument(next.mode, next.resolved)
    },
  )

  function setMode(next: ThemeMode): void {
    setModeSignal(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Ignore storage write errors
    }
  }

  function cycleMode(): void {
    const order: ThemeMode[] = ['system', 'light', 'dark']
    const next = order.at((order.indexOf(mode()) + 1) % order.length) ?? 'system'
    setMode(next)
  }

  return <ThemeContext value={{ mode, resolved, setMode, cycleMode }}>{props.children}</ThemeContext>
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
