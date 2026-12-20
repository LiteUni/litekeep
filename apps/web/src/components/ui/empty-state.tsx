import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface EmptyStateProps {
  icon?: JSX.Element
  title: string
  description?: string
  action?: JSX.Element
  class?: string
}

export function EmptyState(props: EmptyStateProps): JSX.Element {
  return (
    <div
      class={cn(
        'flex flex-col items-center justify-center rounded-[var(--radius-xl)] border border-dashed border-border bg-surface/50 px-6 py-12 text-center',
        props.class,
      )}
    >
      <Show when={props.icon}>
        {icon => (
          <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-surface-muted text-text-muted">
            {icon()}
          </div>
        )}
      </Show>
      <h3 class="text-base font-semibold text-text">{props.title}</h3>
      <Show when={props.description}>{desc => <p class="mt-1 max-w-md text-sm text-text-muted">{desc()}</p>}</Show>
      <Show when={props.action}>{action => <div class="mt-4">{action()}</div>}</Show>
    </div>
  )
}
