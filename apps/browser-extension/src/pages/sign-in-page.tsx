import { Eye, EyeOff, KeyRound } from '@lucide/solid'
import { useNavigate } from '@solidjs/router'
import { Match, Show, Switch, createEffect, createSignal } from 'solid-js'
import { ApiError, createLitekeepClient } from '../api/client'
import { PopupHeader } from '../components/popup-header'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { Input } from '../components/ui/input'
import { cn } from '../lib/cn'
import { useSettings } from '../storage/settings'

type SignInMode = 'password' | 'apiKey'

interface SecretInputProps {
  id: string
  value: string
  visible: boolean
  onToggleVisible: () => void
  onInput: (value: string) => void
  toggleLabel: string
  placeholder?: string
  autocomplete?: string
  class?: string
}

function SecretInput(props: SecretInputProps) {
  return (
    <div class="relative">
      <Input
        id={props.id}
        type={props.visible ? 'text' : 'password'}
        autocomplete={props.autocomplete}
        placeholder={props.placeholder}
        value={props.value}
        onInput={e => props.onInput(e.currentTarget.value)}
        class={cn('pr-9', props.class)}
        required
      />
      <button
        type="button"
        aria-label={props.toggleLabel}
        onClick={() => props.onToggleVisible()}
        class="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-[var(--fg-muted)] hover:text-[var(--fg)]"
      >
        <Show when={props.visible} fallback={<Eye class="size-4" />}>
          <EyeOff class="size-4" />
        </Show>
      </button>
    </div>
  )
}

/**
 * Authenticates the extension via email and password key exchange or a direct API key
 */
export function SignInPage() {
  const { settings, updateSettings } = useSettings()
  const navigate = useNavigate()

  const [mode, setMode] = createSignal<SignInMode>('password')
  const [email, setEmail] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [apiKeyInput, setApiKeyInput] = createSignal('')
  const [showSecret, setShowSecret] = createSignal(false)
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  createEffect(
    () => settings().address,
    address => {
      if (address === '') {
        navigate('/server', { replace: true })
      }
    },
  )

  const handlePasswordSignIn = async (e: SubmitEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      const client = createLitekeepClient(settings())
      const exchanged = await client.exchangeApiKey({
        keyName: 'LiteKeep Browser Extension',
        email: email().trim(),
        password: password(),
      })
      await updateSettings({
        apiKey: exchanged.key,
        apiKeyId: exchanged.id,
      })
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('Invalid email or password')
      } else {
        setError(err instanceof Error ? err.message : 'Sign in failed')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleApiKeySignIn = async (e: SubmitEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)

    try {
      const trimmedKey = apiKeyInput().trim()
      if (trimmedKey === '') {
        throw new Error('API key is required')
      }
      const client = createLitekeepClient({ ...settings(), apiKey: trimmedKey })
      const validation = await client.validateApiKey(trimmedKey)
      if (!validation.success) {
        throw new Error('API key validation failed')
      }
      await updateSettings({
        apiKey: trimmedKey,
        apiKeyId: '',
      })
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('Invalid or revoked API key')
      } else {
        setError(err instanceof Error ? err.message : 'Unable to validate API key')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader />
      <main class="flex flex-1 flex-col p-4">
        <div class="mb-3 flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
          <div class="min-w-0">
            <span class="block text-[11px] text-[var(--fg-subtle)]">Server</span>
            <span class="block truncate font-medium text-[var(--fg)]">{settings().address}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => navigate('/server')}>
            Change
          </Button>
        </div>

        <div
          role="tablist"
          aria-label="Sign-in method"
          class="mb-4 grid grid-cols-2 gap-1 rounded-[var(--radius-md)] bg-[var(--bg-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode() === 'password' ? 'true' : 'false'}
            onClick={() => {
              setMode('password')
              setShowSecret(false)
              setError(null)
            }}
            class={cn(
              'rounded-[var(--radius-sm)] py-1.5 text-xs font-medium transition-colors',
              mode() === 'password'
                ? 'bg-[var(--bg-elevated)] text-[var(--fg)] shadow-xs'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
            )}
          >
            Password
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode() === 'apiKey' ? 'true' : 'false'}
            onClick={() => {
              setMode('apiKey')
              setShowSecret(false)
              setError(null)
            }}
            class={cn(
              'rounded-[var(--radius-sm)] py-1.5 text-xs font-medium transition-colors',
              mode() === 'apiKey'
                ? 'bg-[var(--bg-elevated)] text-[var(--fg)] shadow-xs'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
            )}
          >
            API key
          </button>
        </div>

        <Show when={error() !== null}>
          <div class="mb-3">
            <Callout variant="destructive">{error()}</Callout>
          </div>
        </Show>

        <Switch>
          <Match when={mode() === 'password'}>
            <form onSubmit={e => void handlePasswordSignIn(e)} class="space-y-3">
              <div class="space-y-1.5">
                <label for="signin-email" class="block text-xs font-medium text-[var(--fg)]">
                  Email
                </label>
                <Input
                  id="signin-email"
                  type="email"
                  autocomplete="username"
                  placeholder="you@example.com"
                  value={email()}
                  onInput={e => setEmail(e.currentTarget.value)}
                  required
                />
              </div>

              <div class="space-y-1.5">
                <label for="signin-password" class="block text-xs font-medium text-[var(--fg)]">
                  Password
                </label>
                <SecretInput
                  id="signin-password"
                  value={password()}
                  visible={showSecret()}
                  autocomplete="current-password"
                  toggleLabel={showSecret() ? 'Hide password' : 'Show password'}
                  onToggleVisible={() => setShowSecret(prev => !prev)}
                  onInput={setPassword}
                />
              </div>

              <Button type="submit" loading={submitting()} class="w-full">
                Sign in
              </Button>
            </form>
          </Match>

          <Match when={mode() === 'apiKey'}>
            <form onSubmit={e => void handleApiKeySignIn(e)} class="space-y-3">
              <div class="space-y-1.5">
                <label for="signin-apikey" class="flex items-center gap-1.5 text-xs font-medium text-[var(--fg)]">
                  <KeyRound class="size-3.5 text-[var(--fg-muted)]" aria-hidden="true" />
                  API key
                </label>
                <SecretInput
                  id="signin-apikey"
                  value={apiKeyInput()}
                  visible={showSecret()}
                  placeholder="ak1_..."
                  class="font-mono text-xs"
                  toggleLabel={showSecret() ? 'Hide API key' : 'Show API key'}
                  onToggleVisible={() => setShowSecret(prev => !prev)}
                  onInput={setApiKeyInput}
                />
              </div>

              <Button type="submit" loading={submitting()} class="w-full">
                Connect with API key
              </Button>
            </form>
          </Match>
        </Switch>
      </main>
    </div>
  )
}
