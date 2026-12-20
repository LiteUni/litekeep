import type { ComponentProps } from '@solidjs/web'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from '@lucide/solid'
import { Match, Show, Switch as SolidSwitch, merge, omit } from 'solid-js'
import { cn } from '../../lib/cn'

type CalloutVariant = 'info' | 'success' | 'warning' | 'destructive'

export interface CalloutProps extends ComponentProps<'div'> {
  variant?: CalloutVariant
  title?: string
}

const variantClasses: Record<CalloutVariant, string> = {
  info: 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--fg)]',
  success: 'border-[var(--success)]/35 bg-[var(--success)]/10 text-[var(--fg)]',
  warning: 'border-[var(--warning)]/40 bg-[var(--warning)]/10 text-[var(--fg)]',
  destructive: 'border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-[var(--destructive)]',
}

/**
 * Contextual feedback banner for errors, warnings, and confirmation messages
 */
export function Callout(rawProps: CalloutProps) {
  const defaults: { variant: CalloutVariant } = { variant: 'info' }
  const props = merge(defaults, rawProps)
  const rest = omit(props, 'variant', 'title', 'class', 'children')

  return (
    <div
      {...rest}
      role={props.variant === 'destructive' ? 'alert' : 'status'}
      class={cn(
        'flex items-start gap-2.5 rounded-[var(--radius-md)] border px-3 py-2.5 text-xs leading-relaxed',
        variantClasses[props.variant],
        props.class,
      )}
    >
      <span class="mt-0.5 shrink-0" aria-hidden="true">
        <SolidSwitch>
          <Match when={props.variant === 'destructive'}>
            <CircleAlert class="size-4" />
          </Match>
          <Match when={props.variant === 'warning'}>
            <TriangleAlert class="size-4 text-[var(--warning)]" />
          </Match>
          <Match when={props.variant === 'success'}>
            <CircleCheck class="size-4 text-[var(--success)]" />
          </Match>
          <Match when={props.variant === 'info'}>
            <Info class="size-4 text-[var(--accent)]" />
          </Match>
        </SolidSwitch>
      </span>
      <div class="min-w-0 flex-1 space-y-0.5">
        <Show when={props.title}>
          <p class="font-semibold">{props.title}</p>
        </Show>
        <div>{props.children}</div>
      </div>
    </div>
  )
}
