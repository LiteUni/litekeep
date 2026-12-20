import type { JSX } from '@solidjs/web'
import { createUniqueId, Show } from 'solid-js'
import { cn } from '@/lib/cn'

export interface FieldShellProps {
  id?: string | JSX.RemoveAttribute
  label?: string
  hint?: string
  error?: string
  containerClass?: string
}

export type FieldEventHandler<T extends HTMLElement, E extends Event> =
  | JSX.EventHandlerUnion<T, E>
  | (E extends InputEvent ? JSX.InputEventHandlerUnion<T, E> : never)
  | JSX.ChangeEventHandlerUnion<T, E>

export function invokeEventHandler<T extends HTMLElement, E extends Event>(
  handler: FieldEventHandler<T, E> | undefined,
  event: E & { currentTarget: T; target: Element },
): void {
  if (handler === undefined) {
    return
  }
  if (Array.isArray(handler)) {
    const [fn, arg] = handler as [(data: unknown, ev: E & { currentTarget: T; target: Element }) => void, unknown]
    fn(arg, event)
    return
  }
  if (typeof handler === 'function') {
    const fn = handler as (ev: E & { currentTarget: T; target: Element }) => void
    fn(event)
  }
}

export function buildFieldDescribedBy(fieldId: string, hint?: string, error?: string): string | undefined {
  const ids: string[] = []
  if (hint !== undefined && hint.length > 0) {
    ids.push(`${fieldId}-hint`)
  }
  if (error !== undefined && error.length > 0) {
    ids.push(`${fieldId}-error`)
  }
  return ids.length > 0 ? ids.join(' ') : undefined
}

export function useFieldIds(explicitId: () => string | JSX.RemoveAttribute | undefined): () => string {
  const generatedId = createUniqueId()
  return () => {
    const value = explicitId()
    return typeof value === 'string' && value.length > 0 ? value : generatedId
  }
}

export function FormFieldShell(props: FieldShellProps & { fieldId: string; children: JSX.Element }): JSX.Element {
  return (
    <div class={cn('space-y-1.5', props.containerClass)}>
      <Show when={props.label}>
        {label => (
          <label for={props.fieldId} class="block text-sm font-medium text-text">
            {label()}
          </label>
        )}
      </Show>
      {props.children}
      <Show when={props.hint}>
        {hint => (
          <p id={`${props.fieldId}-hint`} class="text-xs text-text-muted">
            {hint()}
          </p>
        )}
      </Show>
      <Show when={props.error}>
        {err => (
          <p id={`${props.fieldId}-error`} role="alert" class="text-xs font-medium text-danger">
            {err()}
          </p>
        )}
      </Show>
    </div>
  )
}
