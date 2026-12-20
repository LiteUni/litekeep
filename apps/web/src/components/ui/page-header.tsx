import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface PageHeaderProps {
  title: string
  description?: string
  icon?: JSX.Element
  actions?: JSX.Element
  leading?: JSX.Element
  class?: string
}

export function PageHeader(props: PageHeaderProps): JSX.Element {
  return (
    <header
      class={cn(
        'flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between',
        props.class,
      )}
    >
      <div class="flex min-w-0 items-start gap-3">
        <Show when={props.leading}>{leading => <div class="shrink-0 pt-0.5">{leading()}</div>}</Show>
        <Show when={props.icon}>
          {icon => (
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-surface-muted text-text-muted">
              {icon()}
            </div>
          )}
        </Show>
        <div class="min-w-0">
          <h1 class="truncate text-xl font-semibold tracking-tight text-text">{props.title}</h1>
          <Show when={props.description}>{desc => <p class="mt-0.5 text-sm text-text-muted">{desc()}</p>}</Show>
        </div>
      </div>
      <Show when={props.actions}>
        {actions => <div class="flex shrink-0 flex-wrap items-center gap-2">{actions()}</div>}
      </Show>
    </header>
  )
}
