import type { JSX } from '@solidjs/web'
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Database,
  HardDrive,
  Key,
  Link2Off,
  Rss,
  Sliders,
  Sparkles,
  Tags,
  Upload,
  User,
  Webhook,
  Workflow,
} from '@lucide/solid'
import { For, Match, Show, Switch, createMemo } from 'solid-js'
import { PageHeader, Skeleton } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { A, Navigate, useLocation } from '@/router'
import { useAuthSession } from '@/session'
import { AiTab } from './tabs/ai-tab'
import { ApiKeysTab } from './tabs/api-keys-tab'
import { AssetsTab } from './tabs/assets-tab'
import { BackupsTab } from './tabs/backups-tab'
import { BrokenLinksTab } from './tabs/broken-links-tab'
import { CleanupsTab } from './tabs/cleanups-tab'
import { FeedsTab } from './tabs/feeds-tab'
import { ImportTab } from './tabs/import-tab'
import { InfoTab } from './tabs/info-tab'
import { PreferencesTab } from './tabs/preferences-tab'
import { ReadingTab } from './tabs/reading-tab'
import { RulesTab } from './tabs/rules-tab'
import { StatsTab } from './tabs/stats-tab'
import { WebhooksTab } from './tabs/webhooks-tab'

interface SettingsNavItem {
  path: string
  labelKey: string
  fallbackLabel?: string
  icon: (props: { class?: string }) => JSX.Element
}

interface SettingsNavGroup {
  labelKey: string
  items: SettingsNavItem[]
}

const settingsNavGroups: SettingsNavGroup[] = [
  {
    labelKey: 'settings.groups.account',
    items: [
      {
        path: '/settings/info',
        labelKey: 'settings.info.user_info',
        icon: p => <User class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/stats',
        labelKey: 'settings.stats.usage_statistics',
        icon: p => <BarChart3 class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/api-keys',
        labelKey: 'settings.api_keys.api_keys',
        icon: p => <Key class={p.class} aria-hidden="true" />,
      },
    ],
  },
  {
    labelKey: 'settings.groups.preferences',
    items: [
      {
        path: '/settings/preferences',
        labelKey: 'settings.preferences.nav',
        icon: p => <Sliders class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/reading',
        labelKey: 'settings.reading.title',
        icon: p => <BookOpen class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/ai',
        labelKey: 'settings.ai.ai_settings',
        icon: p => <Sparkles class={p.class} aria-hidden="true" />,
      },
    ],
  },
  {
    labelKey: 'settings.groups.data',
    items: [
      {
        path: '/settings/assets',
        labelKey: 'settings.manage_assets.manage_assets',
        icon: p => <HardDrive class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/broken-links',
        labelKey: 'settings.broken_links.broken_links',
        icon: p => <Link2Off class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/cleanups',
        labelKey: 'settings.cleanups.title',
        fallbackLabel: 'Cleanups',
        icon: p => <Tags class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/import',
        labelKey: 'settings.import.import_export',
        icon: p => <Upload class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/backups',
        labelKey: 'settings.backups.backups',
        icon: p => <Database class={p.class} aria-hidden="true" />,
      },
    ],
  },
  {
    labelKey: 'settings.groups.automation',
    items: [
      {
        path: '/settings/rules',
        labelKey: 'settings.rules.rules',
        icon: p => <Workflow class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/feeds',
        labelKey: 'settings.feeds.rss_subscriptions',
        icon: p => <Rss class={p.class} aria-hidden="true" />,
      },
      {
        path: '/settings/webhooks',
        labelKey: 'settings.webhooks.webhooks',
        icon: p => <Webhook class={p.class} aria-hidden="true" />,
      },
    ],
  },
]

const allNavItems = settingsNavGroups.flatMap(group => group.items)

/**
 * Authenticated settings workspace shell with desktop sidebar, mobile pill nav, and nested views
 */
export function SettingsPage(): JSX.Element {
  const { t } = useTranslation()
  const location = useLocation()
  const { isAuthenticated, isLoading } = useAuthSession()

  const activePathname = () => {
    const pathname = location.pathname
    return pathname === '/settings' ? '/settings/info' : pathname
  }

  const importSessionId = createMemo(() => {
    const match = /^\/settings\/import\/([^/?#]+)$/.exec(activePathname())
    return match !== null ? decodeURIComponent(match[1]) : null
  })

  const resolveItemLabel = (item: SettingsNavItem): string => {
    const translated = t(item.labelKey)
    if (translated === item.labelKey && item.fallbackLabel !== undefined) {
      return item.fallbackLabel
    }
    return translated
  }

  return (
    <Show
      when={!isLoading()}
      fallback={
        <div class="mx-auto max-w-6xl space-y-6 p-6">
          <Skeleton class="h-12 w-64" />
          <Skeleton class="h-96 w-full" />
        </div>
      }
    >
      <Show when={isAuthenticated()} fallback={<Navigate to="/signin" replace />}>
        <div class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
          <PageHeader
            title={t('settings.user_settings')}
            actions={
              <A
                href="/dashboard"
                class="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-xs font-medium text-text hover:bg-surface-hover"
              >
                <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.back_to_app')}
              </A>
            }
          />

          <nav aria-label={t('settings.user_settings')} class="mt-4 flex gap-1.5 overflow-x-auto pb-2 lg:hidden">
            <For each={allNavItems}>
              {item => {
                const Icon = item.icon
                return (
                  <A
                    href={item.path}
                    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
                    activeClass="border-accent bg-accent-soft text-accent"
                    inactiveClass="border-border bg-surface text-text-muted hover:text-text"
                  >
                    <Icon class="h-3.5 w-3.5" />
                    {resolveItemLabel(item)}
                  </A>
                )
              }}
            </For>
          </nav>

          <div class="mt-6 flex flex-col gap-8 lg:flex-row lg:items-start">
            <aside class="hidden w-60 shrink-0 space-y-5 lg:sticky lg:top-6 lg:block">
              <For each={settingsNavGroups}>
                {group => (
                  <div class="space-y-1">
                    <p class="px-2.5 text-xs font-semibold uppercase tracking-wider text-text-subtle">
                      {t(group.labelKey)}
                    </p>
                    <div class="space-y-0.5">
                      <For each={group.items}>
                        {item => {
                          const Icon = item.icon
                          const isInfoDefault = () =>
                            item.path === '/settings/info' && location.pathname === '/settings'
                          return (
                            <A
                              href={item.path}
                              class={cn(
                                'flex items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-sm font-medium transition-colors',
                                isInfoDefault() ? 'bg-surface-muted text-text' : undefined,
                              )}
                              activeClass="bg-surface-muted text-text"
                              inactiveClass="text-text-muted hover:bg-surface-hover hover:text-text"
                            >
                              <Icon class="h-4 w-4 shrink-0" />
                              <span class="truncate">{resolveItemLabel(item)}</span>
                            </A>
                          )
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </aside>

            <main class="min-w-0 flex-1">
              <Switch fallback={<InfoTab />}>
                <Match when={activePathname() === '/settings/stats'}>
                  <StatsTab />
                </Match>
                <Match when={activePathname() === '/settings/preferences'}>
                  <PreferencesTab />
                </Match>
                <Match when={activePathname() === '/settings/reading'}>
                  <ReadingTab />
                </Match>
                <Match when={activePathname() === '/settings/ai'}>
                  <AiTab />
                </Match>
                <Match when={activePathname() === '/settings/api-keys'}>
                  <ApiKeysTab />
                </Match>
                <Match when={activePathname() === '/settings/rules'}>
                  <RulesTab />
                </Match>
                <Match when={activePathname() === '/settings/feeds'}>
                  <FeedsTab />
                </Match>
                <Match when={activePathname() === '/settings/webhooks'}>
                  <WebhooksTab />
                </Match>
                <Match when={activePathname() === '/settings/backups'}>
                  <BackupsTab />
                </Match>
                <Match when={importSessionId() !== null}>
                  <ImportTab sessionId={importSessionId()!} />
                </Match>
                <Match when={activePathname() === '/settings/import'}>
                  <ImportTab />
                </Match>
                <Match when={activePathname() === '/settings/assets'}>
                  <AssetsTab />
                </Match>
                <Match when={activePathname() === '/settings/broken-links'}>
                  <BrokenLinksTab />
                </Match>
                <Match when={activePathname() === '/settings/cleanups'}>
                  <CleanupsTab />
                </Match>
              </Switch>
            </main>
          </div>
        </div>
      </Show>
    </Show>
  )
}
