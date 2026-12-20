import type { JSX } from '@solidjs/web'
import { cn } from '@/lib/cn'

export interface SeparatorProps {
  orientation?: 'horizontal' | 'vertical'
  class?: string
}

export function Separator(props: SeparatorProps): JSX.Element {
  const vertical = () => props.orientation === 'vertical'
  return (
    <div
      role="separator"
      aria-orientation={vertical() ? 'vertical' : 'horizontal'}
      class={cn('shrink-0 bg-border', vertical() ? 'h-full w-px' : 'h-px w-full', props.class)}
    />
  )
}
