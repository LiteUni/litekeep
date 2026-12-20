import type { JSX } from '@solidjs/web'
import type { Component } from 'solid-js'
import {
  Archive,
  Bookmark,
  FolderKanban,
  Highlighter,
  PanelLeftClose,
  PanelLeftOpen,
  Rss,
  Search,
  Settings,
  Shield,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from '@lucide/solid'
import { createMemo, For, onSettled, Show } from 'solid-js'
import { createQuery, usersApi } from '@/api'
import { Badge, IconButton, LitekeepLogo } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { attachFluidHover } from '@/lib/fluid-hover'
import { A } from '@/router'
import { localSettings, updateLocalSettings, useAuthSession } from '@/session'

interface NavItemConfig {
  id: string
  href: string
  labelKey: string
  end?: boolean
  icon: Component<{ class?: string }>
  count?: () => number | undefined
}

export interface SidebarProps {
  collapsed?: boolean
  inDrawer?: boolean
  onNavigate?: () => void
  onCloseDrawer?: () => void
}

export function Sidebar(props: SidebarProps): JSX.Element {
  const { t } = useTranslation()
  const { isAuthenticated, isAdmin } = useAuthSession()
  let navRef: HTMLElement | undefined

  const countsQuery = createQuery({
    key: ['users', 'me', 'bookmark-counts'] as const,
    enabled: isAuthenticated,
    fetcher: async () => usersApi.bookmarkCounts(),
  })

  const hasWrappedQuery = createQuery({
    key: ['users', 'me', 'has-wrapped'] as const,
    enabled: isAuthenticated,
    fetcher: async () => usersApi.hasWrapped(),
  })

  const collapsed = () => props.inDrawer !== true && (props.collapsed ?? localSettings().sidebarCollapsed)

  onSettled(() => {
    if (!navRef) {
      return undefined
    }
    return attachFluidHover(navRef, 'a')
  })

  const primaryItems = createMemo<NavItemConfig[]>(() => {
    const counts = countsQuery.data()
    const items: NavItemConfig[] = [
      {
        id: 'bookmarks',
        href: '/dashboard/bookmarks',
        labelKey: 'shell.all_bookmarks',
        end: true,
        icon: Bookmark,
        count: () => counts?.numBookmarks,
      },
      {
        id: 'favourites',
        href: '/dashboard/favourites',
        labelKey: 'shell.favourites',
        icon: Star,
        count: () => counts?.numFavorites,
      },
      {
        id: 'archive',
        href: '/dashboard/archive',
        labelKey: 'shell.archive',
        icon: Archive,
        count: () => counts?.numArchived,
      },
      {
        id: 'search',
        href: '/dashboard/search',
        labelKey: 'shell.search',
        icon: Search,
      },
      {
        id: 'lists',
        href: '/dashboard/lists',
        labelKey: 'shell.lists',
        icon: FolderKanban,
      },
      {
        id: 'tags',
        href: '/dashboard/tags',
        labelKey: 'shell.tags',
        icon: Tag,
      },
      {
        id: 'highlights',
        href: '/dashboard/highlights',
        labelKey: 'shell.highlights',
        icon: Highlighter,
      },
      {
        id: 'feeds',
        href: '/dashboard/feeds',
        labelKey: 'shell.feeds',
        icon: Rss,
      },
      {
        id: 'cleanups',
        href: '/dashboard/cleanups',
        labelKey: 'shell.cleanups',
        icon: Trash2,
      },
    ]
    if (hasWrappedQuery.data()?.hasWrapped === true) {
      items.push({
        id: 'wrapped',
        href: '/dashboard/wrapped',
        labelKey: 'shell.wrapped',
        icon: Sparkles,
      })
    }
    return items
  })

  return (
    <aside
      aria-label={t('shell.navigation')}
      class={cn(
        'flex h-full flex-col border-e border-border bg-surface text-text transition-[width] duration-[var(--t-panel)] ease-[var(--ease-out)]',
        props.inDrawer === true
          ? 'w-full'
          : collapsed()
            ? 'w-[var(--sidebar-collapsed-width)]'
            : 'w-[var(--sidebar-width)]',
      )}
    >
      <div
        class={cn(
          'flex h-14 shrink-0 items-center border-b border-border px-3',
          collapsed() ? 'justify-center' : 'justify-between',
        )}
      >
        <A
          href="/dashboard/bookmarks"
          onClick={() => props.onNavigate?.()}
          class="inline-flex items-center rounded-[var(--radius-md)] focus-visible:outline-2 focus-visible:outline-accent"
        >
          <LitekeepLogo compact={collapsed()} height={26} />
        </A>
        <Show
          when={props.inDrawer !== true}
          fallback={
            <Show when={props.onCloseDrawer}>
              {closeDrawer => (
                <IconButton label={t('shell.close_menu')} size="sm" variant="ghost" onClick={() => closeDrawer()()}>
                  <X class="h-4 w-4" aria-hidden="true" />
                </IconButton>
              )}
            </Show>
          }
        >
          <IconButton
            label={t('shell.toggle_sidebar')}
            size="sm"
            variant="ghost"
            onClick={() => updateLocalSettings({ sidebarCollapsed: !collapsed() })}
            class={collapsed() ? 'hidden' : undefined}
          >
            <PanelLeftClose class="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </Show>
      </div>

      <nav
        ref={el => {
          navRef = el
        }}
        data-fluid-hover=""
        class="flex-1 space-y-0.5 overflow-y-auto px-2 py-3"
      >
        <For each={primaryItems()}>
          {item => {
            const Icon = item.icon
            const label = () => t(item.labelKey)
            return (
              <A
                href={item.href}
                end={item.end}
                onClick={() => props.onNavigate?.()}
                activeClass="bg-accent-soft text-accent font-semibold"
                inactiveClass="text-text-muted hover:text-text"
                title={collapsed() ? label() : undefined}
                class={cn(
                  'flex items-center rounded-[var(--radius-md)] px-2.5 py-2 text-sm transition-colors',
                  collapsed() ? 'justify-center' : 'justify-between gap-2',
                )}
              >
                <span class="flex min-w-0 items-center gap-2.5">
                  <Icon class="h-4 w-4 shrink-0" />
                  <Show when={!collapsed()}>
                    <span class="lk-weight-stable truncate" data-text={label()}>
                      {label()}
                    </span>
                  </Show>
                </span>
                <Show when={!collapsed() && item.count?.() !== undefined}>
                  <Badge variant="secondary" class="tabular-nums text-[11px] px-1.5 py-0">
                    {item.count?.()}
                  </Badge>
                </Show>
              </A>
            )
          }}
        </For>
      </nav>

      <div class="shrink-0 space-y-1 border-t border-border p-2">
        <Show when={collapsed() && props.inDrawer !== true}>
          <div class="flex justify-center pb-1">
            <IconButton
              label={t('shell.toggle_sidebar')}
              size="sm"
              variant="ghost"
              onClick={() => updateLocalSettings({ sidebarCollapsed: false })}
            >
              <PanelLeftOpen class="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        </Show>

        <A
          href="/settings/info"
          onClick={() => props.onNavigate?.()}
          activeClass="bg-accent-soft text-accent font-semibold"
          inactiveClass="text-text-muted hover:bg-surface-hover hover:text-text"
          title={collapsed() ? t('shell.settings') : undefined}
          class={cn(
            'flex items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-sm transition-colors',
            collapsed() ? 'justify-center' : undefined,
          )}
        >
          <Settings class="h-4 w-4 shrink-0" aria-hidden="true" />
          <Show when={!collapsed()}>
            <span class="lk-weight-stable truncate" data-text={t('shell.settings')}>
              {t('shell.settings')}
            </span>
          </Show>
        </A>

        <Show when={isAdmin()}>
          <A
            href="/admin/overview"
            onClick={() => props.onNavigate?.()}
            activeClass="bg-accent-soft text-accent font-semibold"
            inactiveClass="text-text-muted hover:bg-surface-hover hover:text-text"
            title={collapsed() ? t('shell.admin') : undefined}
            class={cn(
              'flex items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-sm transition-colors',
              collapsed() ? 'justify-center' : undefined,
            )}
          >
            <Shield class="h-4 w-4 shrink-0" aria-hidden="true" />
            <Show when={!collapsed()}>
              <span class="lk-weight-stable truncate" data-text={t('shell.admin')}>
                {t('shell.admin')}
              </span>
            </Show>
          </A>
        </Show>
      </div>
    </aside>
  )
}
