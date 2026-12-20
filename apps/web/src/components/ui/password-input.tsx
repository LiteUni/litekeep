import type { JSX } from '@solidjs/web'
import { Eye, EyeOff } from '@lucide/solid'
import { createSignal, omit, Show } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { buildFieldDescribedBy, FormFieldShell, invokeEventHandler, useFieldIds } from './form-field'

export interface PasswordInputProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string
  hint?: string
  error?: string
  containerClass?: string
}

export function PasswordInput(props: PasswordInputProps): JSX.Element {
  const { t } = useTranslation()
  const [visible, setVisible] = createSignal(false)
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

  const toggleLabel = () => (visible() ? t('common.hide_password') : t('common.show_password'))

  return (
    <FormFieldShell
      fieldId={inputId()}
      label={props.label}
      hint={props.hint}
      error={props.error}
      containerClass={props.containerClass}
    >
      <div class="relative">
        <input
          {...rest}
          id={inputId()}
          type={visible() ? 'text' : 'password'}
          onInput={event => invokeEventHandler(props.onInput, event)}
          aria-invalid={props['aria-invalid'] ?? (hasError() ? 'true' : undefined)}
          aria-describedby={props['aria-describedby'] ?? buildFieldDescribedBy(inputId(), props.hint, props.error)}
          class={cn(
            'lk-field-input flex h-9 w-full rounded-[var(--radius-md)] border bg-surface py-1.5 ps-3 pe-10 text-sm text-text shadow-2xs transition-colors placeholder:text-text-subtle focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
            hasError() ? 'border-danger' : 'border-border',
            props.class,
          )}
        />
        <button
          type="button"
          aria-label={toggleLabel()}
          aria-pressed={visible() ? 'true' : 'false'}
          title={toggleLabel()}
          class="absolute inset-y-0 end-0 flex items-center justify-center px-2.5 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent rounded-e-[var(--radius-md)]"
          onClick={() => setVisible(prev => !prev)}
        >
          <Show when={visible()} fallback={<Eye class="h-4 w-4" aria-hidden="true" />}>
            <EyeOff class="h-4 w-4" aria-hidden="true" />
          </Show>
        </button>
      </div>
    </FormFieldShell>
  )
}
