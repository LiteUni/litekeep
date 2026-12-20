import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '@/lib/cn'

export interface SkeletonProps extends JSX.HTMLAttributes<HTMLDivElement> {}

export function Skeleton(props: SkeletonProps): JSX.Element {
  const rest = omit(props, 'class')
  return <div {...rest} aria-hidden="true" class={cn('lk-skeleton', props.class)} />
}
