import type { ComponentProps } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '../../lib/cn'

export interface SwitchProps extends Omit<ComponentProps<'button'>, 'onChange'> {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}

/**
 * Accessible toggle switch
 */
export function Switch(props: SwitchProps) {
  const rest = omit(props, 'checked', 'onCheckedChange', 'class', 'disabled')

  return (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={props.checked ? 'true' : 'false'}
      disabled={props.disabled}
      onClick={() => {
        if (props.disabled !== true) {
          props.onCheckedChange(!props.checked)
        }
      }}
      class={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent p-0.5',
        'transition-colors duration-[var(--duration-enter)] ease-[var(--ease-out)]',
        'disabled:cursor-not-allowed disabled:opacity-50',
        props.checked ? 'bg-[var(--accent)]' : 'bg-[var(--bg-muted)] border-[var(--border-strong)]',
        props.class,
      )}
    >
      <span
        aria-hidden="true"
        class={cn(
          'pointer-events-none block size-3.5 rounded-full bg-white shadow-xs',
          'transition-transform duration-[var(--duration-enter)] ease-[var(--ease-out)]',
          props.checked ? 'translate-x-4' : 'translate-x-0',
        )}
      />
    </button>
  )
}
