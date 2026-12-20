import type { JSX } from '@solidjs/web'
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from '@lucide/solid'
import { Match, omit, Show, Switch } from 'solid-js'
import { cn } from '@/lib/cn'

type AlertVariant = 'info' | 'success' | 'warning' | 'danger'

export interface AlertProps extends JSX.HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant
  title?: string
}

const ALERT_CLASSES: Record<AlertVariant, string> = {
  info: 'border-border bg-surface-muted text-text',
  success: 'border-success/30 bg-success-soft text-success',
  warning: 'border-warning/30 bg-warning-soft text-warning',
  danger: 'border-danger/30 bg-danger-soft text-danger',
}

function AlertIcon(props: { variant: AlertVariant }): JSX.Element {
  return (
    <Switch fallback={<Info class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />}>
      <Match when={props.variant === 'danger'}>
        <AlertCircle class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      </Match>
      <Match when={props.variant === 'warning'}>
        <TriangleAlert class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      </Match>
      <Match when={props.variant === 'success'}>
        <CheckCircle2 class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      </Match>
    </Switch>
  )
}

export function Alert(props: AlertProps): JSX.Element {
  const rest = omit(props, 'variant', 'title', 'class', 'children')
  const variant = () => props.variant ?? 'info'

  return (
    <div
      {...rest}
      role={props.role ?? (variant() === 'danger' ? 'alert' : 'status')}
      class={cn(
        'flex items-start gap-2.5 rounded-[var(--radius-lg)] border px-3.5 py-3 text-sm',
        ALERT_CLASSES[variant()],
        props.class,
      )}
    >
      <AlertIcon variant={variant()} />
      <div class="min-w-0 flex-1 space-y-1">
        <Show when={props.title}>{title => <div class="font-medium text-text">{title()}</div>}</Show>
        <div class="text-sm leading-relaxed text-text-muted">{props.children}</div>
      </div>
    </div>
  )
}
