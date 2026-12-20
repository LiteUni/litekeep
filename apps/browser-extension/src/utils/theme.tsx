import type { ParentProps } from 'solid-js'
import { createEffect, createSignal, onSettled } from 'solid-js'
import { useSettings } from '../storage/settings'

function getSystemDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * Syncs Tailwind dark class and toolbar icon state with extension theme settings
 */
export function ThemeProvider(props: ParentProps) {
  const { settings } = useSettings()
  const [systemDark, setSystemDark] = createSignal(getSystemDark())

  onSettled(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    setSystemDark(mediaQuery.matches)
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches)
    }
    mediaQuery.addEventListener('change', onChange)
    return () => {
      mediaQuery.removeEventListener('change', onChange)
    }
  })

  const resolvedDark = () => {
    const pref = settings().theme
    if (pref === 'dark') return true
    if (pref === 'light') return false
    return systemDark()
  }

  createEffect(resolvedDark, isDark => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isDark)
    }
    if (typeof chrome !== 'undefined' && chrome.action?.setIcon !== undefined) {
      const suffix = isDark ? '-darkmode.png' : '.png'
      void chrome.action.setIcon({
        path: {
          16: `logo-16${suffix}`,
          48: `logo-48${suffix}`,
          128: `logo-128${suffix}`,
        },
      })
    }
  })

  return <>{props.children}</>
}
