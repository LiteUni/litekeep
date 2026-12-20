import type { ComponentProps } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '../../lib/cn'

export interface TextareaProps extends ComponentProps<'textarea'> {
  invalid?: boolean
}

/**
 * Multi-line text input styled with design tokens
 */
export function Textarea(props: TextareaProps) {
  const rest = omit(props, 'class', 'invalid')

  return (
    <textarea
      {...rest}
      aria-invalid={props.invalid ? 'true' : undefined}
      class={cn(
        'min-h-[84px] w-full resize-y rounded-[var(--radius-md)] border bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--fg)]',
        'placeholder:text-[var(--fg-subtle)] shadow-2xs transition-colors duration-[var(--duration-press)]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        props.invalid
          ? 'border-[var(--destructive)] focus-visible:outline-[var(--destructive)]'
          : 'border-[var(--border-strong)]',
        props.class,
      )}
    />
  )
}
