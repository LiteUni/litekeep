import type { JSX } from '@solidjs/web'
import { Bug, Keyboard, Laptop, LogOut, Moon, Settings, Shield, Sun } from '@lucide/solid'
import { Show } from 'solid-js'
import {
  Avatar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useNavigate } from '@/router'
import { useAuthSession, useClientConfig, useTheme } from '@/session'

export interface ProfileMenuProps {
  onOpenShortcuts: () => void
  onOpenReportProblem: () => void
}

export function ProfileMenu(props: ProfileMenuProps): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { user, isAdmin } = useAuthSession()
  const { config } = useClientConfig()
  const { mode, setMode } = useTheme()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={user()?.name ?? t('settings.info.user_info')}
        class="inline-flex shrink-0 items-center gap-2 rounded-full border border-border bg-surface p-0.5 sm:pe-2.5 text-sm font-medium text-text hover:bg-surface-hover transition-colors"
      >
        <Avatar src={user()?.image} name={user()?.name ?? user()?.email} size="sm" />
        <span class="hidden max-w-28 truncate sm:inline">{user()?.name ?? user()?.email ?? ''}</span>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" class="w-56">
        <Show when={user()}>
          {current => (
            <div class="px-2.5 py-2">
              <p class="truncate text-sm font-semibold text-text">{current().name ?? ''}</p>
              <p class="truncate text-xs text-text-muted">{current().email ?? ''}</p>
            </div>
          )}
        </Show>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('shell.theme')}</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => setMode('system')}>
          <Laptop class="h-4 w-4" aria-hidden="true" />
          <span class="flex-1">{t('shell.theme_system')}</span>
          <Show when={mode() === 'system'}>
            <span class="text-xs text-accent">•</span>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setMode('light')}>
          <Sun class="h-4 w-4" aria-hidden="true" />
          <span class="flex-1">{t('shell.theme_light')}</span>
          <Show when={mode() === 'light'}>
            <span class="text-xs text-accent">•</span>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setMode('dark')}>
          <Moon class="h-4 w-4" aria-hidden="true" />
          <span class="flex-1">{t('shell.theme_dark')}</span>
          <Show when={mode() === 'dark'}>
            <span class="text-xs text-accent">•</span>
          </Show>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate('/settings/info')}>
          <Settings class="h-4 w-4" aria-hidden="true" />
          <span>{t('shell.settings')}</span>
        </DropdownMenuItem>
        <Show when={isAdmin()}>
          <DropdownMenuItem onClick={() => navigate('/admin/overview')}>
            <Shield class="h-4 w-4" aria-hidden="true" />
            <span>{t('shell.admin')}</span>
          </DropdownMenuItem>
        </Show>
        <DropdownMenuItem onClick={props.onOpenShortcuts}>
          <Keyboard class="h-4 w-4" aria-hidden="true" />
          <span>{t('shell.keyboard_shortcuts')}</span>
        </DropdownMenuItem>
        <Show when={config().problemReports.enabled}>
          <DropdownMenuItem onClick={props.onOpenReportProblem}>
            <Bug class="h-4 w-4" aria-hidden="true" />
            <span>{t('shell.report_problem')}</span>
          </DropdownMenuItem>
        </Show>
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onClick={() => navigate('/logout')}>
          <LogOut class="h-4 w-4" aria-hidden="true" />
          <span>{t('actions.sign_out')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
