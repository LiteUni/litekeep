import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface LitekeepLogoProps {
  compact?: boolean
  class?: string
  height?: number
}

export function LitekeepLogo(props: LitekeepLogoProps): JSX.Element {
  const height = () => props.height ?? 28

  return (
    <span class={cn('inline-flex items-center gap-2.5 select-none text-text', props.class)}>
      <svg width={height()} height={height()} viewBox="0 0 32 32" fill="none" aria-hidden="true" class="shrink-0">
        <rect width="32" height="32" rx="8" fill="currentColor" />
        <path
          d="M10 8.5C10 7.94772 10.4477 7.5 11 7.5H14.5C15.0523 7.5 15.5 7.94772 15.5 8.5V23.5C15.5 24.0523 15.0523 24.5 14.5 24.5H11C10.4477 24.5 10 24.0523 10 23.5V8.5Z"
          fill="var(--bg)"
        />
        <path
          d="M17.5 12.2C17.5 11.75 17.8 11.35 18.23 11.24C20.9 10.55 23 12.55 23 15.5V23.55C23 24.22 22.24 24.6 21.69 24.2L20.47 23.32C20.19 23.12 19.81 23.12 19.53 23.32L18.31 24.2C17.98 24.44 17.5 24.2 17.5 23.79V12.2Z"
          fill="var(--bg)"
        />
      </svg>
      <Show when={props.compact !== true}>
        <span class="text-base font-semibold tracking-tight text-text">LiteKeep</span>
      </Show>
    </span>
  )
}
