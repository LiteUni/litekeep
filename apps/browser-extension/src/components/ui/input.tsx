import type { ComponentProps } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '../../lib/cn'

export interface InputProps extends ComponentProps<'input'> {
  invalid?: boolean
}

/**
 * Single-line text input styled with design tokens and validation state
 */
export function Input(props: InputProps) {
  const rest = omit(props, 'class', 'invalid')

  return (
    <input
      {...rest}
      aria-invalid={props.invalid ? 'true' : undefined}
      class={cn(
        'h-9 w-full rounded-[var(--radius-md)] border bg-[var(--bg-elevated)] px-3 py-1.5 text-sm text-[var(--fg)]',
        'placeholder:text-[var(--fg-subtle)] shadow-2xs transition-colors duration-[var(--duration-press)]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        props.invalid
          ? 'border-[var(--destructive)] focus-visible:outline-[var(--destructive)]'
          : 'border-[var(--border-strong)] user-invalid:border-[var(--destructive)]',
        props.class,
      )}
    />
  )
}
