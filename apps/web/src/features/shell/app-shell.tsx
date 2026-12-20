import type { CommandItem } from '@/components/ui'
import type { JSX } from '@solidjs/web'
import {
  Archive,
  Bookmark,
  FolderKanban,
  Highlighter,
  Keyboard,
  Laptop,
  LogOut,
  Menu,
  Moon,
  Rss,
  Search,
  Settings,
  Shield,
  Star,
  Sun,
  Tag,
  Trash2,
} from '@lucide/solid'
import { createMemo, createSignal, onSettled, Show } from 'solid-js'
import { CommandPalette, Dialog, DialogContent, IconButton, Kbd, LitekeepLogo, Spinner } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { A, Navigate, useLocation, useNavigate } from '@/router'
import { clearBookmarkSelection, isBulkSelectionMode, useAuthSession, useClientConfig, useTheme } from '@/session'
import { BulkActionBar } from './bulk-action-bar'
import { ProfileMenu } from './profile-menu'
import { QuickAddBar } from './quick-add-bar'
import { ProblemReportDialog, ShortcutsDialog } from './shell-dialogs'
import { Sidebar } from './sidebar'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function AppShell(props: { children?: JSX.Element }): JSX.Element {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const { isAuthenticated, isLoading, isAdmin } = useAuthSession()
  const { config } = useClientConfig()
  const { setMode } = useTheme()

  const [drawerOpen, setDrawerOpen] = createSignal(false)
  const [paletteOpen, setPaletteOpen] = createSignal(false)
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false)
  const [reportOpen, setReportOpen] = createSignal(false)

  onSettled(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(prev => !prev)
        return
      }
      if (event.key === 'Escape' && isBulkSelectionMode()) {
        clearBookmarkSelection()
        return
      }
      if (isEditableTarget(event.target)) {
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        navigate('/dashboard/search')
      } else if (event.key === '?') {
        event.preventDefault()
        setShortcutsOpen(true)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  })

  const commandItems = createMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'nav-bookmarks',
        label: t('shell.all_bookmarks'),
        group: t('shell.command_group_navigation'),
        icon: <Bookmark class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/bookmarks'),
      },
      {
        id: 'nav-favourites',
        label: t('shell.favourites'),
        group: t('shell.command_group_navigation'),
        icon: <Star class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/favourites'),
      },
      {
        id: 'nav-archive',
        label: t('shell.archive'),
        group: t('shell.command_group_navigation'),
        icon: <Archive class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/archive'),
      },
      {
        id: 'nav-search',
        label: t('shell.search'),
        group: t('shell.command_group_navigation'),
        shortcut: ['/'],
        icon: <Search class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/search'),
      },
      {
        id: 'nav-lists',
        label: t('shell.lists'),
        group: t('shell.command_group_navigation'),
        icon: <FolderKanban class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/lists'),
      },
      {
        id: 'nav-tags',
        label: t('shell.tags'),
        group: t('shell.command_group_navigation'),
        icon: <Tag class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/tags'),
      },
      {
        id: 'nav-highlights',
        label: t('shell.highlights'),
        group: t('shell.command_group_navigation'),
        icon: <Highlighter class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/highlights'),
      },
      {
        id: 'nav-feeds',
        label: t('shell.feeds'),
        group: t('shell.command_group_navigation'),
        icon: <Rss class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/feeds'),
      },
      {
        id: 'nav-cleanups',
        label: t('shell.cleanups'),
        group: t('shell.command_group_navigation'),
        icon: <Trash2 class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/dashboard/cleanups'),
      },
      {
        id: 'nav-settings',
        label: t('shell.settings'),
        group: t('shell.command_group_navigation'),
        icon: <Settings class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/settings/info'),
      },
    ]

    if (isAdmin()) {
      items.push({
        id: 'nav-admin',
        label: t('shell.admin'),
        group: t('shell.command_group_navigation'),
        icon: <Shield class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/admin/overview'),
      })
    }

    items.push(
      {
        id: 'theme-system',
        label: `${t('shell.theme')}: ${t('shell.theme_system')}`,
        group: t('shell.command_group_theme'),
        icon: <Laptop class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => setMode('system'),
      },
      {
        id: 'theme-light',
        label: `${t('shell.theme')}: ${t('shell.theme_light')}`,
        group: t('shell.command_group_theme'),
        icon: <Sun class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => setMode('light'),
      },
      {
        id: 'theme-dark',
        label: `${t('shell.theme')}: ${t('shell.theme_dark')}`,
        group: t('shell.command_group_theme'),
        icon: <Moon class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => setMode('dark'),
      },
      {
        id: 'action-shortcuts',
        label: t('shell.keyboard_shortcuts'),
        group: t('shell.command_group_actions'),
        shortcut: ['?'],
        icon: <Keyboard class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => setShortcutsOpen(true),
      },
      {
        id: 'action-signout',
        label: t('actions.sign_out'),
        group: t('shell.command_group_actions'),
        icon: <LogOut class="h-4 w-4" aria-hidden="true" />,
        onSelect: () => navigate('/logout'),
      },
    )

    return items
  })

  const redirectTarget = () => `/signin?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`

  return (
    <Show
      when={!isLoading()}
      fallback={
        <div class="flex min-h-dvh items-center justify-center bg-bg">
          <Spinner size="lg" />
        </div>
      }
    >
      <Show when={isAuthenticated()} fallback={<Navigate to={redirectTarget()} replace />}>
        <div class="flex min-h-dvh bg-bg text-text">
          <div class="sticky top-0 hidden h-dvh shrink-0 md:block">
            <Sidebar />
          </div>

          <div class="flex min-w-0 flex-1 flex-col">
            <header class="sticky top-0 z-30 border-b border-border bg-bg/95 backdrop-blur-sm">
              <div class="flex h-14 items-center gap-2.5 px-3 sm:px-5">
                <div class="flex items-center gap-2 md:hidden">
                  <IconButton
                    label={t('shell.open_menu')}
                    size="sm"
                    variant="ghost"
                    onClick={() => setDrawerOpen(true)}
                  >
                    <Menu class="h-5 w-5" aria-hidden="true" />
                  </IconButton>
                  <A href="/dashboard/bookmarks" class="inline-flex items-center">
                    <LitekeepLogo compact height={24} />
                  </A>
                </div>

                <div class="min-w-0 flex-1">
                  <QuickAddBar />
                </div>

                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  class="hidden h-9 items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface px-2.5 text-xs text-text-muted hover:bg-surface-hover lg:inline-flex"
                >
                  <Search class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('shell.command_palette_trigger')}</span>
                  <Kbd keys={['mod', 'K']} />
                </button>

                <ProfileMenu
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                  onOpenReportProblem={() => setReportOpen(true)}
                />
              </div>
            </header>

            <main class="mx-auto w-full max-w-7xl flex-1 px-3 py-5 pb-20 sm:px-6 md:pb-8">{props.children}</main>
          </div>
        </div>

        <nav
          aria-label={t('shell.navigation')}
          class="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface/95 backdrop-blur-sm md:hidden"
        >
          <A
            href="/dashboard/bookmarks"
            end
            activeClass="text-accent font-semibold"
            inactiveClass="text-text-muted"
            class="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px]"
          >
            <Bookmark class="h-4 w-4" aria-hidden="true" />
            <span>{t('common.home')}</span>
          </A>
          <A
            href="/dashboard/favourites"
            activeClass="text-accent font-semibold"
            inactiveClass="text-text-muted"
            class="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px]"
          >
            <Star class="h-4 w-4" aria-hidden="true" />
            <span>{t('shell.favourites')}</span>
          </A>
          <A
            href="/dashboard/search"
            activeClass="text-accent font-semibold"
            inactiveClass="text-text-muted"
            class="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px]"
          >
            <Search class="h-4 w-4" aria-hidden="true" />
            <span>{t('common.search')}</span>
          </A>
          <A
            href="/dashboard/lists"
            activeClass="text-accent font-semibold"
            inactiveClass="text-text-muted"
            class="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px]"
          >
            <FolderKanban class="h-4 w-4" aria-hidden="true" />
            <span>{t('common.lists')}</span>
          </A>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            class="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] text-text-muted"
          >
            <Menu class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.more')}</span>
          </button>
        </nav>

        <Dialog open={drawerOpen()} onOpenChange={setDrawerOpen}>
          <DialogContent drawer>
            <Sidebar inDrawer onNavigate={() => setDrawerOpen(false)} onCloseDrawer={() => setDrawerOpen(false)} />
          </DialogContent>
        </Dialog>

        <BulkActionBar />

        <CommandPalette
          open={paletteOpen()}
          onOpenChange={setPaletteOpen}
          items={commandItems()}
          placeholder={t('shell.command_palette_placeholder')}
          emptyMessage={t('shell.command_palette_empty')}
        />

        <ShortcutsDialog open={shortcutsOpen()} onOpenChange={setShortcutsOpen} />

        <Show when={config().problemReports.enabled}>
          <ProblemReportDialog open={reportOpen()} onOpenChange={setReportOpen} />
        </Show>
      </Show>
    </Show>
  )
}
