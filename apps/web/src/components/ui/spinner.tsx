import type { JSX } from '@solidjs/web'
import { cn } from '@/lib/cn'

type SpinnerSize = 'xs' | 'sm' | 'md' | 'lg'

export interface SpinnerProps {
  size?: SpinnerSize
  class?: string
  label?: string
}

const SIZE_CLASSES: Record<SpinnerSize, string> = {
  xs: 'h-3 w-3 border-[1.5px]',
  sm: 'h-4 w-4 border-2',
  md: 'h-5 w-5 border-2',
  lg: 'h-7 w-7 border-[2.5px]',
}

export function Spinner(props: SpinnerProps): JSX.Element {
  return (
    <span
      role="status"
      aria-label={props.label ?? 'Loading'}
      class={cn(
        'inline-block rounded-full border-current border-e-transparent lk-spin shrink-0',
        SIZE_CLASSES[props.size ?? 'sm'],
        props.class,
      )}
    />
  )
}
