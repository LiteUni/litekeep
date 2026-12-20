import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { ApiError } from '@/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, pushToast } from '@/components/ui'
import { cn } from '@/lib/cn'

export interface SettingsSectionProps {
  id?: string
  title: string
  description?: string
  actions?: JSX.Element
  danger?: boolean
  children: JSX.Element
  class?: string
}

/**
 * Standard card container for a logical settings group
 */
export function SettingsSection(props: SettingsSectionProps): JSX.Element {
  return (
    <Card id={props.id} class={cn(props.danger === true ? 'border-danger/40' : undefined, props.class)}>
      <CardHeader class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div class="space-y-1">
          <CardTitle class={props.danger === true ? 'text-danger' : undefined}>{props.title}</CardTitle>
          <Show when={props.description}>{desc => <CardDescription>{desc()}</CardDescription>}</Show>
        </div>
        <Show when={props.actions}>
          {actions => <div class="flex shrink-0 flex-wrap items-center gap-2">{actions()}</div>}
        </Show>
      </CardHeader>
      <CardContent class="space-y-4">{props.children}</CardContent>
    </Card>
  )
}

export interface SettingsRowProps {
  label: string
  description?: string
  children: JSX.Element
  class?: string
}

/**
 * Two-column setting row pairing label and description with a control
 */
export function SettingsRow(props: SettingsRowProps): JSX.Element {
  return (
    <div
      class={cn(
        'flex flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6',
        props.class,
      )}
    >
      <div class="min-w-0 space-y-0.5">
        <p class="text-sm font-medium text-text">{props.label}</p>
        <Show when={props.description}>{desc => <p class="text-xs text-text-muted">{desc()}</p>}</Show>
      </div>
      <div class="shrink-0">{props.children}</div>
    </div>
  )
}

/**
 * Extracts a user-facing error message from API or runtime errors
 */
export function getActionErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.message.length > 0) {
    return error.message
  }
  if (error instanceof Error && error.message.length > 0) {
    return error.message
  }
  return fallback
}

/**
 * Displays a consistent error toast for failed settings or admin actions
 */
export function showErrorToast(title: string, error: unknown): void {
  pushToast({
    title,
    description: getActionErrorMessage(error, title),
    variant: 'error',
  })
}

/**
 * Displays a concise confirmation toast
 */
export function showSuccessToast(title: string): void {
  pushToast({ title, variant: 'success' })
}
