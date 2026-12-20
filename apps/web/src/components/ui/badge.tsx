import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '@/lib/cn'

type BadgeVariant = 'default' | 'secondary' | 'accent' | 'outline' | 'success' | 'warning' | 'danger'

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-text text-bg border-transparent',
  secondary: 'bg-surface-muted text-text-muted border-transparent',
  accent: 'bg-accent-soft text-accent border-transparent',
  outline: 'bg-transparent text-text-muted border-border',
  success: 'bg-success-soft text-success border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
}

export function Badge(props: BadgeProps): JSX.Element {
  const rest = omit(props, 'variant', 'class', 'children')

  return (
    <span {...rest} class={cn('lk-badge border', BADGE_CLASSES[props.variant ?? 'secondary'], props.class)}>
      {props.children}
    </span>
  )
}
