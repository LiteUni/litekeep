import type { ComponentProps } from '@solidjs/web'
import { LoaderCircle } from '@lucide/solid'
import { omit } from 'solid-js'
import { cn } from '../../lib/cn'

/**
 * Animated loading indicator
 */
export function Spinner(props: ComponentProps<typeof LoaderCircle>) {
  const rest = omit(props, 'class')

  return <LoaderCircle {...rest} aria-hidden="true" class={cn('size-4 shrink-0 animate-spin', props.class)} />
}
