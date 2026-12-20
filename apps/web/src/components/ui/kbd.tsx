import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { isAppleDevice } from '@/lib/format'

export interface KbdProps {
  keys?: string[]
  children?: JSX.Element
  class?: string
}

function formatKeyToken(token: string, apple: boolean): string {
  const lower = token.toLowerCase()
  if (lower === 'mod') {
    return apple ? '⌘' : 'Ctrl'
  }
  if (lower === 'alt' || lower === 'option') {
    return apple ? '⌥' : 'Alt'
  }
  if (lower === 'shift') {
    return apple ? '⇧' : 'Shift'
  }
  if (lower === 'enter' || lower === 'return') {
    return '↵'
  }
  return token
}

export function Kbd(props: KbdProps): JSX.Element {
  const apple = isAppleDevice()

  return (
    <Show
      when={props.keys !== undefined && props.keys.length > 0}
      fallback={
        <kbd
          class={cn(
            'inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-text-muted leading-none',
            props.class,
          )}
        >
          {props.children}
        </kbd>
      }
    >
      <span class={cn('inline-flex items-center gap-0.5', props.class)}>
        <For each={props.keys}>
          {token => (
            <kbd class="inline-flex min-w-5 items-center justify-center rounded-[var(--radius-sm)] border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-text-muted leading-none">
              {formatKeyToken(token, apple)}
            </kbd>
          )}
        </For>
      </span>
    </Show>
  )
}
