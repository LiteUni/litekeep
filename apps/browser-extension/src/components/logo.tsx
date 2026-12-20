import type { ComponentProps } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '../lib/cn'

/**
 * LiteKeep brand mark
 */
export function Logo(props: ComponentProps<'span'>) {
  const rest = omit(props, 'class')

  return (
    <span {...rest} class={cn('inline-flex items-center gap-2 select-none', props.class)}>
      <img src="/logo-128.png" alt="" class="size-5 dark:hidden" />
      <img src="/logo-128-darkmode.png" alt="" class="hidden size-5 dark:block" />
      <span class="text-sm font-semibold tracking-tight text-[var(--fg)]">LiteKeep</span>
    </span>
  )
}
