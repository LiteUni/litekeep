import type { ButtonProps } from './button'
import type { JSX } from '@solidjs/web'
import { createSignal, omit, Show } from 'solid-js'
import { Button } from './button'

export interface ActionButtonProps extends Omit<ButtonProps, 'onClick' | 'loading'> {
  onClick: (event: MouseEvent & { currentTarget: HTMLButtonElement; target: Element }) => void | Promise<unknown>
  loading?: boolean
  loadingText?: string
}

/** Button that tracks an async click handler and prevents duplicate submissions */
export function ActionButton(props: ActionButtonProps): JSX.Element {
  const [pending, setPending] = createSignal(false)
  const rest = omit(props, 'onClick', 'loading', 'loadingText', 'children')

  async function handleClick(event: MouseEvent & { currentTarget: HTMLButtonElement; target: Element }): Promise<void> {
    if (pending() || props.loading === true) {
      return
    }
    const result = props.onClick(event)
    if (result instanceof Promise) {
      setPending(true)
      try {
        await result
      } finally {
        setPending(false)
      }
    }
  }

  const isBusy = () => pending() || props.loading === true

  return (
    <Button {...rest} loading={isBusy()} onClick={event => void handleClick(event)}>
      <Show when={isBusy() && props.loadingText !== undefined} fallback={props.children}>
        {props.loadingText}
      </Show>
    </Button>
  )
}
