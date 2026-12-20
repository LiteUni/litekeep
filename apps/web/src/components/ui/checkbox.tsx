import type { JSX } from '@solidjs/web'
import { Check, Minus } from '@lucide/solid'
import { createEffect, createUniqueId, omit, Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface CheckboxProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label?: string
  checked?: boolean
  indeterminate?: boolean
  onChange?: (checked: boolean) => void
  containerClass?: string
}

export function Checkbox(props: CheckboxProps): JSX.Element {
  const generatedId = createUniqueId()
  const inputId = () => props.id ?? generatedId
  const rest = omit(props, 'id', 'label', 'checked', 'indeterminate', 'onChange', 'class', 'containerClass')
  let inputRef: HTMLInputElement | undefined

  createEffect(
    () => props.indeterminate === true,
    indeterminate => {
      if (inputRef) {
        inputRef.indeterminate = indeterminate
      }
    },
  )

  return (
    <label
      for={inputId()}
      class={cn(
        'inline-flex items-center gap-2 text-sm text-text select-none',
        props.disabled === true ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        props.containerClass,
      )}
    >
      <span class="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <input
          {...rest}
          ref={el => {
            inputRef = el
          }}
          id={inputId()}
          type="checkbox"
          checked={props.checked ?? false}
          onChange={event => props.onChange?.(event.currentTarget.checked)}
          class={cn(
            'peer h-4 w-4 appearance-none rounded-[4px] border border-border-strong bg-surface transition-colors checked:border-accent checked:bg-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed',
            props.class,
          )}
        />
        <span class="pointer-events-none absolute inset-0 flex items-center justify-center text-accent-fg opacity-0 peer-checked:opacity-100">
          <Show
            when={props.indeterminate === true}
            fallback={<Check class="h-3 w-3 stroke-[2.5]" aria-hidden="true" />}
          >
            <Minus class="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
          </Show>
        </span>
      </span>
      <Show when={props.label}>{label => <span>{label()}</span>}</Show>
    </label>
  )
}
