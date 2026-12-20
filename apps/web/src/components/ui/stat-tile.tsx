import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface StatTileProps {
  label: string
  value: string | number
  hint?: string
  icon?: JSX.Element
  class?: string
}

export function StatTile(props: StatTileProps): JSX.Element {
  return (
    <div
      class={cn(
        'flex flex-col justify-between gap-2 rounded-[var(--radius-lg)] border border-border bg-surface p-4 shadow-2xs',
        props.class,
      )}
    >
      <div class="flex items-center justify-between gap-2 text-xs font-medium text-text-muted">
        <span class="truncate">{props.label}</span>
        <Show when={props.icon}>{icon => <span class="shrink-0 text-text-subtle">{icon()}</span>}</Show>
      </div>
      <div class="text-2xl font-semibold tracking-tight text-text tabular-nums">{props.value}</div>
      <Show when={props.hint}>{hint => <p class="text-xs text-text-subtle">{hint()}</p>}</Show>
    </div>
  )
}
