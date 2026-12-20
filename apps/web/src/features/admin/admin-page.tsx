import type { JSX } from '@solidjs/web'
import { Activity, ArrowLeft, Shield, Users, Wrench } from '@lucide/solid'
import { For, Match, Show, Switch } from 'solid-js'
import { EmptyState, PageHeader, Skeleton } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { A, Navigate, useLocation } from '@/router'
import { useAuthSession } from '@/session'
import { JobsTab } from './tabs/jobs-tab'
import { OverviewTab } from './tabs/overview-tab'
import { ToolsTab } from './tabs/tools-tab'
import { UsersTab } from './tabs/users-tab'

interface AdminNavItem {
  path: string
  label: string
  icon: (props: { class?: string }) => JSX.Element
}

/**
 * Admin console shell restricted to admin users with overview, users/invites, jobs, and tools
 */
export function AdminPage(): JSX.Element {
  const { t } = useTranslation()
  const location = useLocation()
  const { isAuthenticated, isAdmin, isLoading } = useAuthSession()

  const navItems = (): AdminNavItem[] => [
    {
      path: '/admin/overview',
      label: t('admin.server_stats.server_stats'),
      icon: p => <Shield class={p.class} aria-hidden="true" />,
    },
    {
      path: '/admin/users',
      label: t('admin.users_list.users_list'),
      icon: p => <Users class={p.class} aria-hidden="true" />,
    },
    {
      path: '/admin/jobs',
      label: t('admin.background_jobs.background_jobs'),
      icon: p => <Activity class={p.class} aria-hidden="true" />,
    },
    {
      path: '/admin/tools',
      label: t('admin.admin_tools.admin_tools'),
      icon: p => <Wrench class={p.class} aria-hidden="true" />,
    },
  ]

  const activePathname = () => {
    const pathname = location.pathname
    if (pathname === '/admin') return '/admin/overview'
    if (pathname === '/admin/admin_tools') return '/admin/tools'
    return pathname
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
        <Show
          when={isAdmin()}
          fallback={
            <div class="mx-auto max-w-lg px-4 py-16">
              <EmptyState
                icon={<Shield class="h-5 w-5" aria-hidden="true" />}
                title={t('admin.admins_only.title')}
                description={t('admin.admins_only.description')}
                action={
                  <A
                    href="/dashboard"
                    class="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-md)] bg-accent px-4 text-sm font-medium text-accent-fg"
                  >
                    {t('admin.admins_only.back_home')}
                  </A>
                }
              />
            </div>
          }
        >
          <div class="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <PageHeader
              title={t('admin.admin_settings')}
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

            <nav aria-label={t('admin.admin_settings')} class="mt-4 flex gap-1.5 overflow-x-auto pb-2 lg:hidden">
              <For each={navItems()}>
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
                      {item.label}
                    </A>
                  )
                }}
              </For>
            </nav>

            <div class="mt-6 flex flex-col gap-8 lg:flex-row lg:items-start">
              <aside class="hidden w-60 shrink-0 space-y-1 lg:sticky lg:top-6 lg:block">
                <For each={navItems()}>
                  {item => {
                    const Icon = item.icon
                    const isDefaultOverview = () => item.path === '/admin/overview' && location.pathname === '/admin'
                    return (
                      <A
                        href={item.path}
                        class={cn(
                          'flex items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-sm font-medium transition-colors',
                          isDefaultOverview() ? 'bg-surface-muted text-text' : undefined,
                        )}
                        activeClass="bg-surface-muted text-text"
                        inactiveClass="text-text-muted hover:bg-surface-hover hover:text-text"
                      >
                        <Icon class="h-4 w-4 shrink-0" />
                        <span class="truncate">{item.label}</span>
                      </A>
                    )
                  }}
                </For>
              </aside>

              <main class="min-w-0 flex-1">
                <Switch fallback={<OverviewTab />}>
                  <Match when={activePathname() === '/admin/users'}>
                    <UsersTab />
                  </Match>
                  <Match when={activePathname() === '/admin/jobs'}>
                    <JobsTab />
                  </Match>
                  <Match when={activePathname() === '/admin/tools'}>
                    <ToolsTab />
                  </Match>
                </Switch>
              </main>
            </div>
          </div>
        </Show>
      </Show>
    </Show>
  )
}
