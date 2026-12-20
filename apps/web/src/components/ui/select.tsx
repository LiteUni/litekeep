import type { JSX } from '@solidjs/web'
import { ChevronDown } from '@lucide/solid'
import { createEffect, For, omit, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { buildFieldDescribedBy, FormFieldShell, invokeEventHandler, useFieldIds } from './form-field'

interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends JSX.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  hint?: string
  error?: string
  options?: SelectOption[]
  placeholder?: string
  containerClass?: string
}

export function Select(props: SelectProps): JSX.Element {
  const selectId = useFieldIds(() => props.id)
  const hasError = () => props.error !== undefined && props.error.length > 0
  let selectEl: HTMLSelectElement | undefined
  const rest = omit(
    props,
    'id',
    'label',
    'hint',
    'error',
    'options',
    'placeholder',
    'class',
    'containerClass',
    'children',
    'aria-invalid',
    'aria-describedby',
    'onChange',
    'value',
  )

  // Sync value after options render so non-first and async options select properly
  createEffect(
    () => [props.value, props.options] as const,
    ([value]) => {
      if (selectEl && value !== undefined) {
        selectEl.value = String(value)
      }
    },
  )

  return (
    <FormFieldShell
      fieldId={selectId()}
      label={props.label}
      hint={props.hint}
      error={props.error}
      containerClass={props.containerClass}
    >
      <div class="relative">
        <select
          {...rest}
          ref={el => {
            selectEl = el
          }}
          id={selectId()}
          onChange={event => invokeEventHandler(props.onChange, event)}
          aria-invalid={props['aria-invalid'] ?? (hasError() ? 'true' : undefined)}
          aria-describedby={props['aria-describedby'] ?? buildFieldDescribedBy(selectId(), props.hint, props.error)}
          class={cn(
            'lk-field-input flex h-9 w-full appearance-none rounded-[var(--radius-md)] border bg-surface py-1.5 ps-3 pe-9 text-sm text-text shadow-2xs transition-colors focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
            hasError() ? 'border-danger' : 'border-border',
            props.class,
          )}
        >
          <Show when={props.placeholder}>
            {placeholder => (
              <option value="" disabled>
                {placeholder()}
              </option>
            )}
          </Show>
          <Show when={props.options} fallback={props.children}>
            {items => (
              <For each={items()}>
                {option => (
                  <option
                    value={option.value}
                    disabled={option.disabled}
                    selected={props.value !== undefined ? option.value === String(props.value) : undefined}
                  >
                    {option.label}
                  </option>
                )}
              </For>
            )}
          </Show>
        </select>
        <ChevronDown
          class="pointer-events-none absolute inset-y-0 end-2.5 my-auto h-4 w-4 text-text-muted"
          aria-hidden="true"
        />
      </div>
    </FormFieldShell>
  )
}
