import type { JSX } from '@solidjs/web'
import { createSignal, Show } from 'solid-js'
import { cn } from '@/lib/cn'

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg'

export interface AvatarProps {
  src?: string | null
  name?: string | null
  alt?: string
  size?: AvatarSize
  class?: string
}

const AVATAR_SIZES: Record<AvatarSize, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-12 w-12 text-base',
}

function getInitials(name?: string | null): string {
  if (name === undefined || name === null) {
    return '?'
  }
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(p => p.length > 0)
  if (parts.length === 0) {
    return '?'
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase()
  }
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

export function Avatar(props: AvatarProps): JSX.Element {
  const [failed, setFailed] = createSignal(false)
  const showImage = () => props.src !== undefined && props.src !== null && props.src.length > 0 && !failed()

  return (
    <span
      class={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface-muted font-medium text-text-muted select-none',
        AVATAR_SIZES[props.size ?? 'md'],
        props.class,
      )}
    >
      <Show when={showImage()} fallback={<span>{getInitials(props.name)}</span>}>
        <img
          src={props.src ?? undefined}
          alt={props.alt ?? props.name ?? ''}
          class="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </Show>
    </span>
  )
}
