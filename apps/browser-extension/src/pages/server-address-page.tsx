import { Server } from '@lucide/solid'
import { useLocation, useNavigate } from '@solidjs/router'
import { Show, createSignal, untrack } from 'solid-js'
import { PopupHeader } from '../components/popup-header'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { Input } from '../components/ui/input'
import { Textarea } from '../components/ui/textarea'
import { useSettings } from '../storage/settings'
import { parseCustomHeadersJson, parseServerAddress } from '../utils/url'

/**
 * Configures the LiteKeep server URL and optional custom HTTP headers
 */
export function ServerAddressPage() {
  const { settings, updateSettings } = useSettings()
  const location = useLocation<{ canGoBack?: boolean }>()
  const navigate = useNavigate()
  const canGoBack = () => Boolean(location.state?.canGoBack)

  const initialSettings = untrack(settings)
  const initialHeaders =
    Object.keys(initialSettings.customHeaders).length > 0 ? JSON.stringify(initialSettings.customHeaders, null, 2) : ''

  const [address, setAddress] = createSignal(initialSettings.address)
  const [customHeadersRaw, setCustomHeadersRaw] = createSignal(initialHeaders)
  const [error, setError] = createSignal<string | null>(null)
  const [submitting, setSubmitting] = createSignal(false)

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      const normalizedAddress = parseServerAddress(address())
      const parsedHeaders = parseCustomHeadersJson(customHeadersRaw())

      const healthResponse = await fetch(`${normalizedAddress}/api/health`, {
        method: 'GET',
        headers: parsedHeaders,
      })
      if (!healthResponse.ok) {
        throw new Error(`Server health check failed with status ${healthResponse.status}`)
      }

      const addressChanged = normalizedAddress !== settings().address
      await updateSettings({
        address: normalizedAddress,
        customHeaders: parsedHeaders,
        ...(addressChanged ? { apiKey: '', apiKeyId: '' } : {}),
      })

      if (canGoBack() && !addressChanged && settings().apiKey !== '') {
        navigate(-1)
      } else if (settings().apiKey !== '' && !addressChanged) {
        navigate('/', { replace: true })
      } else {
        navigate('/signin', { replace: true })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to LiteKeep server')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader showBack={canGoBack()} />
      <main class="flex flex-1 flex-col justify-between p-4">
        <form onSubmit={e => void handleSubmit(e)} class="space-y-4">
          <div class="space-y-1">
            <div class="flex items-center gap-2 text-sm font-semibold text-[var(--fg)]">
              <Server class="size-4 text-[var(--accent)]" aria-hidden="true" />
              <h1>Connect to LiteKeep</h1>
            </div>
            <p class="text-xs text-[var(--fg-muted)]">Enter the URL of your LiteKeep instance to continue.</p>
          </div>

          <Show when={error() !== null}>
            <Callout variant="destructive">{error()}</Callout>
          </Show>

          <div class="space-y-1.5">
            <label for="server-address" class="block text-xs font-medium text-[var(--fg)]">
              Server address
            </label>
            <Input
              id="server-address"
              type="url"
              inputmode="url"
              placeholder="https://litekeep.example.com"
              value={address()}
              onInput={e => setAddress(e.currentTarget.value)}
              required
            />
          </div>

          <details class="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] p-2.5">
            <summary class="cursor-pointer text-xs font-medium text-[var(--fg-muted)] select-none">
              Custom HTTP headers (optional)
            </summary>
            <div class="mt-2.5 space-y-1.5">
              <label for="custom-headers" class="block text-[11px] text-[var(--fg-subtle)]">
                JSON object of header names to string values
              </label>
              <Textarea
                id="custom-headers"
                placeholder='{"CF-Access-Client-Id": "..."}'
                value={customHeadersRaw()}
                onInput={e => setCustomHeadersRaw(e.currentTarget.value)}
                class="min-h-[68px] font-mono text-xs"
              />
            </div>
          </details>

          <Button type="submit" loading={submitting()} class="w-full">
            Save and continue
          </Button>
        </form>
      </main>
    </div>
  )
}
