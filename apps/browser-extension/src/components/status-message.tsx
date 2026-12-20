import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'

export interface StatusMessageProps {
  icon?: JSX.Element
  title: string
  description?: string
  actions?: JSX.Element
}

/**
 * Centered status display for loading, unsupported tab, or error states
 */
export function StatusMessage(props: StatusMessageProps) {
  return (
    <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <Show when={props.icon !== undefined}>
        <div class="flex size-10 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--fg-muted)]">
          {props.icon}
        </div>
      </Show>
      <div class="space-y-1">
        <h1 class="text-sm font-semibold text-[var(--fg)]">{props.title}</h1>
        <Show when={props.description !== undefined && props.description !== ''}>
          <p class="max-w-[280px] text-xs leading-relaxed text-[var(--fg-muted)]">{props.description}</p>
        </Show>
      </div>
      <Show when={props.actions !== undefined}>
        <div class="mt-1 flex flex-wrap items-center justify-center gap-2">{props.actions}</div>
      </Show>
    </div>
  )
}
