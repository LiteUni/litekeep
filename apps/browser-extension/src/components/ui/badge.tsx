import type { ComponentProps } from '@solidjs/web'
import { merge, omit } from 'solid-js'
import { cn } from '../../lib/cn'

type BadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive'

export interface BadgeProps extends ComponentProps<'span'> {
  variant?: BadgeVariant
}

const variantClasses: Record<BadgeVariant, string> = {
  default: 'bg-[var(--primary)] text-[var(--primary-fg)]',
  secondary: 'bg-[var(--bg-subtle)] text-[var(--fg)] border border-[var(--border)]',
  outline: 'border border-[var(--border-strong)] text-[var(--fg)]',
  destructive: 'bg-[var(--destructive)] text-[var(--destructive-fg)]',
}

/**
 * Compact status or label pill
 */
export function Badge(rawProps: BadgeProps) {
  const defaults: { variant: BadgeVariant } = { variant: 'secondary' }
  const props = merge(defaults, rawProps)
  const rest = omit(props, 'variant', 'class', 'children')

  return (
    <span
      {...rest}
      class={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium leading-4',
        variantClasses[props.variant],
        props.class,
      )}
    >
      {props.children}
    </span>
  )
}
