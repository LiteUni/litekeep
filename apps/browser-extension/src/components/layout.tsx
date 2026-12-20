import type { ParentProps } from 'solid-js'
import { Show } from 'solid-js'
import { useSettings } from '../storage/settings'
import { Spinner } from './ui/spinner'

/**
 * Root popup and options shell waiting for persisted settings before rendering routes
 */
export function Layout(props: ParentProps) {
  const { loaded } = useSettings()

  return (
    <div class="mx-auto flex min-h-[420px] w-[380px] max-w-full flex-col bg-[var(--bg)] text-[var(--fg)]">
      <Show
        when={loaded()}
        fallback={
          <div class="flex flex-1 items-center justify-center p-6">
            <Spinner class="size-5 text-[var(--fg-muted)]" />
          </div>
        }
      >
        {props.children}
      </Show>
    </div>
  )
}
