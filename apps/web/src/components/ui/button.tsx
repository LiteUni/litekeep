import type { ClassValue } from '@/lib/cn'
import type { JSX } from '@solidjs/web'
import { omit, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { Spinner } from './spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'link'

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  fullWidth?: boolean
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg border-transparent hover:bg-accent-hover shadow-xs',
  secondary: 'bg-surface-muted text-text border-transparent hover:bg-surface-hover',
  outline: 'bg-surface text-text border-border hover:bg-surface-hover hover:border-border-strong',
  ghost: 'bg-transparent text-text-muted border-transparent hover:bg-surface-hover hover:text-text',
  danger: 'bg-danger text-danger-fg border-transparent hover:bg-danger-hover shadow-xs',
  link: 'bg-transparent text-accent border-transparent underline-offset-4 hover:underline px-0 h-auto',
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-[var(--radius-sm)]',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-[var(--radius-md)]',
  md: 'h-9 px-4 text-sm gap-2 rounded-[var(--radius-md)]',
  lg: 'h-10 px-5 text-sm gap-2 rounded-[var(--radius-lg)]',
}

export function buttonVariants(options?: {
  variant?: ButtonVariant
  size?: ButtonSize | 'none'
  fullWidth?: boolean
  class?: ClassValue
}): string {
  const variant = options?.variant ?? 'primary'
  const size = options?.size ?? 'md'
  return cn(
    'inline-flex items-center justify-center font-medium border whitespace-nowrap select-none lk-pressable disabled:opacity-50 disabled:pointer-events-none',
    VARIANT_CLASSES[variant],
    variant === 'link' || size === 'none' ? '' : SIZE_CLASSES[size],
    options?.fullWidth === true ? 'w-full' : undefined,
    options?.class,
  )
}

export function Button(props: ButtonProps): JSX.Element {
  const rest = omit(props, 'variant', 'size', 'loading', 'fullWidth', 'class', 'children', 'type', 'disabled')
  const isDisabled = () => props.disabled === true || props.loading === true

  return (
    <button
      {...rest}
      type={props.type ?? 'button'}
      disabled={isDisabled()}
      aria-busy={props.loading === true ? 'true' : undefined}
      class={buttonVariants({
        variant: props.variant,
        size: props.size,
        fullWidth: props.fullWidth,
        class: props.class,
      })}
    >
      <Show when={props.loading === true}>
        <Spinner size="xs" />
      </Show>
      {props.children}
    </button>
  )
}
