import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '@/lib/cn'
import { buildFieldDescribedBy, FormFieldShell, invokeEventHandler, useFieldIds } from './form-field'

export interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  hint?: string
  error?: string
  containerClass?: string
}

export function Textarea(props: TextareaProps): JSX.Element {
  const inputId = useFieldIds(() => props.id)
  const hasError = () => props.error !== undefined && props.error.length > 0
  const rest = omit(
    props,
    'id',
    'label',
    'hint',
    'error',
    'class',
    'containerClass',
    'aria-invalid',
    'aria-describedby',
    'onInput',
  )

  return (
    <FormFieldShell
      fieldId={inputId()}
      label={props.label}
      hint={props.hint}
      error={props.error}
      containerClass={props.containerClass}
    >
      <textarea
        {...rest}
        id={inputId()}
        onInput={event => invokeEventHandler(props.onInput, event)}
        aria-invalid={props['aria-invalid'] ?? (hasError() ? 'true' : undefined)}
        aria-describedby={props['aria-describedby'] ?? buildFieldDescribedBy(inputId(), props.hint, props.error)}
        class={cn(
          'lk-field-input flex min-h-22 w-full rounded-[var(--radius-md)] border bg-surface px-3 py-2 text-sm text-text shadow-2xs transition-colors placeholder:text-text-subtle focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          hasError() ? 'border-danger' : 'border-border',
          props.class,
        )}
      />
    </FormFieldShell>
  )
}
