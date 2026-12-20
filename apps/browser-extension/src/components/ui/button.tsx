import type { ComponentProps, JSX } from '@solidjs/web'
import { Show, merge, omit } from 'solid-js'
import { cn } from '../../lib/cn'
import { Spinner } from './spinner'

type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive'
type ButtonSize = 'default' | 'sm' | 'icon'

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

const variantClasses: Record<ButtonVariant, string> = {
  default: 'bg-[var(--primary)] text-[var(--primary-fg)] hover:opacity-90 shadow-xs',
  secondary: 'bg-[var(--bg-subtle)] text-[var(--fg)] hover:bg-[var(--bg-muted)] border border-[var(--border)]',
  outline: 'border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--fg)] hover:bg-[var(--hover)]',
  ghost: 'bg-transparent text-[var(--fg)] hover:bg-[var(--hover)]',
  destructive: 'bg-[var(--destructive)] text-[var(--destructive-fg)] hover:opacity-90 shadow-xs',
}

const sizeClasses: Record<ButtonSize, string> = {
  default: 'h-9 px-3.5 text-sm',
  sm: 'h-7 px-2.5 text-xs',
  icon: 'size-8 p-0',
}

/**
 * Interactive button supporting visual variants, sizes, and loading spinner
 */
export function Button(rawProps: ButtonProps) {
  const defaults: {
    variant: ButtonVariant
    size: ButtonSize
    type: JSX.ButtonHTMLAttributes<HTMLButtonElement>['type']
  } = {
    variant: 'default',
    size: 'default',
    type: 'button',
  }
  const props = merge(defaults, rawProps)
  const rest = omit(props, 'variant', 'size', 'loading', 'class', 'children', 'disabled')

  return (
    <button
      {...rest}
      disabled={props.disabled === true || props.loading === true}
      class={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-md)] font-medium whitespace-nowrap select-none',
        'transition-all duration-[var(--duration-press)] ease-[var(--ease-out)] active:scale-[0.98]',
        'disabled:pointer-events-none disabled:opacity-50',
        variantClasses[props.variant],
        sizeClasses[props.size],
        props.class,
      )}
    >
      <Show when={props.loading}>
        <Spinner class="size-3.5" />
      </Show>
      {props.children}
    </button>
  )
}
