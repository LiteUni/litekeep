import { ArrowLeft, ExternalLink, LogOut, Settings } from '@lucide/solid'
import { useLocation, useNavigate } from '@solidjs/router'
import { Show } from 'solid-js'
import { createLitekeepClient } from '../api/client'
import { useSettings } from '../storage/settings'
import { openExtensionTab } from '../utils/url'
import { Logo } from './logo'
import { Button } from './ui/button'

export interface PopupHeaderProps {
  showBack?: boolean
  onBack?: () => void
}

/**
 * Top bar with LiteKeep branding and quick navigation controls
 */
export function PopupHeader(props: PopupHeaderProps) {
  const { settings, signOut } = useSettings()
  const location = useLocation()
  const navigate = useNavigate()

  const handleOpenDashboard = () => {
    const address = settings().address
    if (address !== '') {
      openExtensionTab(`${address}/dashboard`)
    }
  }

  const handleSignOut = async () => {
    const current = settings()
    if (current.address !== '' && current.apiKey !== '' && current.apiKeyId !== '') {
      try {
        await createLitekeepClient(current).deleteApiKey(current.apiKeyId)
      } catch {
        // Proceed with local credential removal even when server key was already revoked
      }
    }
    await signOut()
    navigate('/signin', { replace: true })
  }

  return (
    <header class="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3">
      <div class="flex items-center gap-1.5">
        <Show when={props.showBack === true}>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Go back"
            onClick={() => {
              if (props.onBack) {
                props.onBack()
              } else {
                navigate(-1)
              }
            }}
          >
            <ArrowLeft class="size-4" />
          </Button>
        </Show>
        <Logo />
      </div>

      <div class="flex items-center gap-1">
        <Show when={settings().address !== '' && settings().apiKey !== ''}>
          <Button
            variant="ghost"
            size="icon"
            title="Open LiteKeep"
            aria-label="Open LiteKeep"
            onClick={handleOpenDashboard}
          >
            <ExternalLink class="size-4" />
          </Button>
        </Show>

        <Show when={location.pathname !== '/options'}>
          <Button
            variant="ghost"
            size="icon"
            title="Options"
            aria-label="Options"
            onClick={() => navigate('/options', { state: { canGoBack: true } })}
          >
            <Settings class="size-4" />
          </Button>
        </Show>

        <Show when={settings().apiKey !== ''}>
          <Button
            variant="ghost"
            size="icon"
            title="Sign out"
            aria-label="Sign out"
            onClick={() => void handleSignOut()}
          >
            <LogOut class="size-4" />
          </Button>
        </Show>
      </div>
    </header>
  )
}
