import type { JSX } from '@solidjs/web'
import { UploadCloud } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { formatBytes } from '@/lib/format'
import { Button } from './button'

export interface FileDropzoneProps {
  accept?: string
  multiple?: boolean
  maxSizeBytes?: number
  disabled?: boolean
  loading?: boolean
  label?: string
  description?: string
  buttonLabel?: string
  onFiles: (files: File[]) => void | Promise<unknown>
  onError?: (message: string) => void
  class?: string
}

export function FileDropzone(props: FileDropzoneProps): JSX.Element {
  const [dragging, setDragging] = createSignal(false)
  let inputRef: HTMLInputElement | undefined

  function validateAndEmit(list: FileList | null): void {
    if (!list || list.length === 0 || props.disabled === true) {
      return
    }
    const maxBytes = props.maxSizeBytes
    const accepted: File[] = []
    for (const file of Array.from(list)) {
      if (maxBytes !== undefined && file.size > maxBytes) {
        props.onError?.(`${file.name} exceeds ${formatBytes(maxBytes)}`)
        continue
      }
      accepted.push(file)
    }
    if (accepted.length > 0) {
      void props.onFiles(props.multiple === true ? accepted : [accepted[0]])
    }
  }

  return (
    <div
      onDragOver={event => {
        if (props.disabled === true) {
          return
        }
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={event => {
        const next = event.relatedTarget
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
          setDragging(false)
        }
      }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        validateAndEmit(event.dataTransfer?.files ?? null)
      }}
      class={cn(
        'flex flex-col items-center justify-center gap-3 rounded-[var(--radius-xl)] border-2 border-dashed px-6 py-8 text-center transition-colors',
        dragging() ? 'border-accent bg-accent-soft' : 'border-border bg-surface/60',
        props.disabled === true ? 'opacity-60 pointer-events-none' : undefined,
        props.class,
      )}
    >
      <input
        ref={el => {
          inputRef = el
        }}
        type="file"
        accept={props.accept}
        multiple={props.multiple}
        disabled={props.disabled}
        class="sr-only"
        onChange={event => {
          validateAndEmit(event.currentTarget.files)
          event.currentTarget.value = ''
        }}
      />
      <div class="flex h-11 w-11 items-center justify-center rounded-full bg-surface-muted text-text-muted">
        <UploadCloud class="h-5 w-5" aria-hidden="true" />
      </div>
      <div class="space-y-1">
        <Show when={props.label}>{label => <p class="text-sm font-medium text-text">{label()}</p>}</Show>
        <Show when={props.description}>{desc => <p class="text-xs text-text-muted">{desc()}</p>}</Show>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={props.loading}
        disabled={props.disabled}
        onClick={() => inputRef?.click()}
      >
        {props.buttonLabel ?? 'Choose file'}
      </Button>
    </div>
  )
}
