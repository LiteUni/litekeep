import type { ApiUserProfile } from '../api/client'
import type { ThemePreference } from '../storage/settings'
import { useLocation, useNavigate } from '@solidjs/router'
import { For, Show, createSignal, onSettled } from 'solid-js'
import { createLitekeepClient } from '../api/client'
import { PopupHeader } from '../components/popup-header'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { Switch } from '../components/ui/switch'
import { cn } from '../lib/cn'
import { clearAllCachedBadges } from '../storage/badge-cache'
import { useSettings } from '../storage/settings'

const themeOptions: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/**
 * Extension preferences for server, theme, SingleFile capture, and badge behavior
 */
export function OptionsPage() {
  const { settings, updateSettings, signOut } = useSettings()
  const location = useLocation<{ canGoBack?: boolean }>()
  const navigate = useNavigate()
  const canGoBack = () => Boolean(location.state?.canGoBack)

  const [profile, setProfile] = createSignal<ApiUserProfile | null>(null)
  const [notice, setNotice] = createSignal<string | null>(null)
  const [warning, setWarning] = createSignal<string | null>(null)

  onSettled(() => {
    const current = settings()
    if (current.address === '' || current.apiKey === '') {
      return
    }
    void createLitekeepClient(current)
      .getMe()
      .then(user => setProfile(user))
      .catch(() => setProfile(null))
  })

  const handleToggleSingleFile = (nextEnabled: boolean) => {
    setWarning(null)
    setNotice(null)
    if (!nextEnabled) {
      void updateSettings({ enableSingleFile: false })
      return
    }
    // Request host permission synchronously off the switch click gesture
    const permPromise =
      typeof chrome !== 'undefined' && chrome.permissions?.request !== undefined
        ? chrome.permissions.request({ origins: ['<all_urls>'] })
        : Promise.resolve(true)

    void (async () => {
      const granted = await permPromise
      if (!granted) {
        setWarning('Site access permission is required to capture SingleFile snapshots automatically')
        return
      }
      await updateSettings({ enableSingleFile: true })
    })()
  }

  const handleClearBadgeCache = async () => {
    setWarning(null)
    await clearAllCachedBadges()
    setNotice('Badge cache cleared')
  }

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader showBack={canGoBack()} />
      <main class="flex flex-1 flex-col gap-4 p-4">
        <h1 class="text-sm font-semibold text-[var(--fg)]">Extension options</h1>

        <Show when={warning() !== null}>
          <Callout variant="warning">{warning()}</Callout>
        </Show>
        <Show when={notice() !== null}>
          <Callout variant="success">{notice()}</Callout>
        </Show>

        <section class="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-xs font-medium text-[var(--fg)]">Server connection</p>
              <p class="truncate text-xs text-[var(--fg-muted)]">
                {settings().address !== '' ? settings().address : 'Not configured'}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => navigate('/server', { state: { canGoBack: true } })}>
              Configure
            </Button>
          </div>

          <div class="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
            <div class="min-w-0">
              <p class="text-xs font-medium text-[var(--fg)]">Account</p>
              <p class="truncate text-xs text-[var(--fg-muted)]">
                <Show when={settings().apiKey !== ''} fallback="Signed out">
                  {profile()?.email ?? 'Authenticated'}
                </Show>
              </p>
            </div>
            <Show
              when={settings().apiKey !== ''}
              fallback={
                <Button size="sm" onClick={() => navigate('/signin')}>
                  Sign in
                </Button>
              }
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void signOut().then(() => {
                    setProfile(null)
                    navigate('/signin', { replace: true })
                  })
                }}
              >
                Sign out
              </Button>
            </Show>
          </div>
        </section>

        <section class="space-y-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
          <p class="text-xs font-medium text-[var(--fg)]">Theme</p>
          <div class="grid grid-cols-3 gap-1 rounded-[var(--radius-md)] bg-[var(--bg-subtle)] p-1">
            <For each={themeOptions}>
              {option => (
                <button
                  type="button"
                  aria-pressed={settings().theme === option.value ? 'true' : 'false'}
                  onClick={() => void updateSettings({ theme: option.value })}
                  class={cn(
                    'rounded-[var(--radius-sm)] py-1.5 text-xs font-medium transition-colors',
                    settings().theme === option.value
                      ? 'bg-[var(--bg-elevated)] text-[var(--fg)] shadow-xs'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                  )}
                >
                  {option.label}
                </button>
              )}
            </For>
          </div>
        </section>

        <section class="space-y-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <p class="text-xs font-medium text-[var(--fg)]">Auto-save SingleFile snapshot</p>
              <p class="text-[11px] text-[var(--fg-subtle)]">Capture offline HTML automatically when saving</p>
            </div>
            <Switch
              aria-label="Auto-save SingleFile snapshot"
              checked={settings().enableSingleFile}
              onCheckedChange={handleToggleSingleFile}
            />
          </div>

          <div class="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
            <div class="min-w-0">
              <p class="text-xs font-medium text-[var(--fg)]">Show toolbar badge</p>
              <p class="text-[11px] text-[var(--fg-subtle)]">Mark pages already saved in LiteKeep</p>
            </div>
            <Switch
              aria-label="Show toolbar badge"
              checked={settings().enableBadge}
              onCheckedChange={next => void updateSettings({ enableBadge: next })}
            />
          </div>

          <div class="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <span class="text-xs text-[var(--fg-muted)]">Cached badge lookups</span>
            <Button variant="outline" size="sm" onClick={() => void handleClearBadgeCache()}>
              Clear cache
            </Button>
          </div>
        </section>
      </main>
    </div>
  )
}
