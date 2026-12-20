import type { JSX } from '@solidjs/web'
import { Laptop, Moon, Sun } from '@lucide/solid'
import { Match, Show, Switch } from 'solid-js'
import { IconButton, LitekeepLogo } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A } from '@/router'
import { useClientConfig, useTheme } from '@/session'

export function sanitizeRedirectPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (raw === undefined || raw === null || raw.length === 0) {
    return fallback
  }
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return fallback
  }
  return raw
}

export interface AuthLayoutProps {
  title: string
  subtitle?: string
  children: JSX.Element
  footer?: JSX.Element
}

export function AuthLayout(props: AuthLayoutProps): JSX.Element {
  const { t } = useTranslation()
  const { config } = useClientConfig()
  const { mode, cycleMode } = useTheme()

  return (
    <div class="relative flex min-h-dvh flex-col justify-between bg-bg px-4 py-8 text-text">
      <div class="flex items-center justify-end">
        <IconButton label={t('shell.theme')} variant="ghost" size="sm" onClick={cycleMode}>
          <Switch fallback={<Laptop class="h-4 w-4" aria-hidden="true" />}>
            <Match when={mode() === 'light'}>
              <Sun class="h-4 w-4" aria-hidden="true" />
            </Match>
            <Match when={mode() === 'dark'}>
              <Moon class="h-4 w-4" aria-hidden="true" />
            </Match>
          </Switch>
        </IconButton>
      </div>

      <main class="mx-auto w-full max-w-md space-y-6">
        <div class="flex flex-col items-center text-center">
          <A
            href="/"
            class="mb-4 inline-flex items-center focus-visible:outline-2 focus-visible:outline-accent rounded-[var(--radius-md)]"
          >
            <LitekeepLogo height={32} />
          </A>
          <h1 class="text-2xl font-semibold tracking-tight text-text">{props.title}</h1>
          <Show when={props.subtitle}>{sub => <p class="mt-1 text-sm text-text-muted">{sub()}</p>}</Show>
        </div>

        <div class="rounded-[var(--radius-xl)] border border-border bg-surface p-6 shadow-sm">{props.children}</div>

        <Show when={props.footer}>{footer => <div class="text-center text-sm text-text-muted">{footer()}</div>}</Show>
      </main>

      <footer class="mt-8 flex flex-wrap items-center justify-center gap-4 text-xs text-text-subtle">
        <Show when={config().legal.termsOfServiceUrl}>
          {url => (
            <a
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              class="hover:text-text underline-offset-4 hover:underline"
            >
              {t('auth.terms_of_service')}
            </a>
          )}
        </Show>
        <Show when={config().legal.privacyPolicyUrl}>
          {url => (
            <a
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              class="hover:text-text underline-offset-4 hover:underline"
            >
              {t('auth.privacy_policy')}
            </a>
          )}
        </Show>
      </footer>
    </div>
  )
}
