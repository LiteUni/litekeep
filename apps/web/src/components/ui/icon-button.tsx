import type { ButtonVariant } from './button'
import type { JSX } from '@solidjs/web'
import { omit, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { buttonVariants } from './button'
import { Spinner } from './spinner'

type IconButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface IconButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  variant?: ButtonVariant
  size?: IconButtonSize
  loading?: boolean
}

const ICON_SIZE_CLASSES: Record<IconButtonSize, string> = {
  xs: 'h-7 w-7 p-0 shrink-0 rounded-[var(--radius-sm)]',
  sm: 'h-8 w-8 p-0 shrink-0 rounded-[var(--radius-md)]',
  md: 'h-9 w-9 p-0 shrink-0 rounded-[var(--radius-md)]',
  lg: 'h-10 w-10 p-0 shrink-0 rounded-[var(--radius-lg)]',
}

export function IconButton(props: IconButtonProps): JSX.Element {
  const rest = omit(
    props,
    'label',
    'variant',
    'size',
    'loading',
    'class',
    'children',
    'type',
    'disabled',
    'aria-label',
    'title',
  )

  return (
    <button
      {...rest}
      type={props.type ?? 'button'}
      aria-label={props['aria-label'] ?? props.label}
      title={props.title ?? props.label}
      disabled={props.disabled === true || props.loading === true}
      aria-busy={props.loading === true ? 'true' : undefined}
      class={cn(
        buttonVariants({ variant: props.variant ?? 'ghost', size: 'none' }),
        ICON_SIZE_CLASSES[props.size ?? 'md'],
        props.class,
      )}
    >
      <Show when={props.loading === true} fallback={props.children}>
        <Spinner size="xs" />
      </Show>
    </button>
  )
}
