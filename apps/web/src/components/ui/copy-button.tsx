import type { ButtonSize, ButtonVariant } from './button'
import type { JSX } from '@solidjs/web'
import { Check, Copy } from '@lucide/solid'
import { createSignal, onSettled, Show } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { Button } from './button'

export interface CopyButtonProps {
  value: string
  label?: string
  copiedLabel?: string
  variant?: ButtonVariant
  size?: ButtonSize
  class?: string
}

export function CopyButton(props: CopyButtonProps): JSX.Element {
  const { t } = useTranslation()
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  onSettled(() => {
    return () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  })

  async function handleCopy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(props.value)
      setCopied(true)
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      timer = setTimeout(setCopied, 1800, false)
    } catch {
      setCopied(false)
    }
  }

  const label = () => (copied() ? (props.copiedLabel ?? t('actions.copied')) : (props.label ?? t('actions.copy')))

  return (
    <Button
      variant={props.variant ?? 'outline'}
      size={props.size ?? 'sm'}
      aria-live="polite"
      class={cn('gap-1.5', props.class)}
      onClick={() => void handleCopy()}
    >
      <Show when={copied()} fallback={<Copy class="h-3.5 w-3.5" aria-hidden="true" />}>
        <Check class="h-3.5 w-3.5 text-success" aria-hidden="true" />
      </Show>
      <span>{label()}</span>
    </Button>
  )
}
