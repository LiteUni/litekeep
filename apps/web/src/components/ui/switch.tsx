import type { JSX } from '@solidjs/web'
import { createUniqueId, omit, Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface SwitchProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label?: string
  description?: string
  checked?: boolean
  onChange?: (checked: boolean) => void
  containerClass?: string
}

export function Switch(props: SwitchProps): JSX.Element {
  const generatedId = createUniqueId()
  const inputId = () => props.id ?? generatedId
  const rest = omit(props, 'id', 'label', 'description', 'checked', 'onChange', 'class', 'containerClass')

  return (
    <div class={cn('flex items-start justify-between gap-3', props.containerClass)}>
      <Show when={props.label !== undefined || props.description !== undefined}>
        <div class="space-y-0.5">
          <Show when={props.label}>
            {label => (
              <label for={inputId()} class="block text-sm font-medium text-text cursor-pointer">
                {label()}
              </label>
            )}
          </Show>
          <Show when={props.description}>{desc => <p class="text-xs text-text-muted">{desc()}</p>}</Show>
        </div>
      </Show>
      <input
        {...rest}
        id={inputId()}
        type="checkbox"
        role="switch"
        checked={props.checked ?? false}
        aria-checked={props.checked === true ? 'true' : 'false'}
        onChange={event => props.onChange?.(event.currentTarget.checked)}
        class={cn('lk-switch', props.class)}
      />
    </div>
  )
}
