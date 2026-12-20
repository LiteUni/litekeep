import type { ComponentProps } from '@solidjs/web'
import type { ParentProps } from 'solid-js'
import { X } from '@lucide/solid'
import { createContext, createEffect, createUniqueId, onCleanup, omit, untrack, useContext } from 'solid-js'
import { cn } from '../../lib/cn'

interface DialogContextValue {
  open: () => boolean
  onOpenChange: (open: boolean) => void
  titleId: string
  descriptionId: string
}

const DialogContext = createContext<DialogContextValue>()

export interface DialogProps extends ParentProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Modal dialog container backed by native top-layer <dialog>
 */
export function Dialog(props: DialogProps) {
  const titleId = createUniqueId()
  const descriptionId = createUniqueId()

  return (
    <DialogContext
      value={{
        open: () => props.open,
        onOpenChange: next => props.onOpenChange(next),
        titleId,
        descriptionId,
      }}
    >
      {props.children}
    </DialogContext>
  )
}

export interface DialogContentProps extends ComponentProps<'dialog'> {
  hideCloseButton?: boolean
}

/**
 * Modal dialog surface using showModal and light-dismiss semantics
 */
export function DialogContent(props: DialogContentProps) {
  const ctx = useContext(DialogContext)
  const rest = omit(props, 'class', 'children', 'hideCloseButton')
  let dialogEl: HTMLDialogElement | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined

  const openConnectedModal = () => {
    if (!dialogEl || dialogEl.open || !dialogEl.isConnected || !untrack(() => ctx.open())) return
    dialogEl.showModal()
  }

  const syncDialog = (isOpen: boolean) => {
    if (!dialogEl) return
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer)
      closeTimer = undefined
      dialogEl.removeAttribute('data-closing')
    }
    if (isOpen) {
      if (dialogEl.isConnected) {
        openConnectedModal()
      } else {
        queueMicrotask(openConnectedModal)
      }
      return
    }
    if (dialogEl.open) {
      dialogEl.setAttribute('data-closing', '')
      // Wait for CSS close transition or close synchronously in non-animated environments
      const prefersReduced =
        typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      if (prefersReduced) {
        dialogEl.removeAttribute('data-closing')
        dialogEl.close()
      } else {
        closeTimer = setTimeout(() => {
          dialogEl?.removeAttribute('data-closing')
          if (dialogEl?.open) {
            dialogEl.close()
          }
        }, 160)
      }
    }
  }

  createEffect(ctx.open, isOpen => {
    syncDialog(isOpen)
  })

  onCleanup(() => {
    if (closeTimer !== undefined) clearTimeout(closeTimer)
  })

  return (
    <dialog
      {...rest}
      ref={el => {
        dialogEl = el
      }}
      closedby="any"
      aria-labelledby={ctx.titleId}
      aria-describedby={ctx.descriptionId}
      onCancel={e => {
        e.preventDefault()
        ctx.onOpenChange(false)
      }}
      onClick={e => {
        if (e.target === dialogEl) {
          ctx.onOpenChange(false)
        }
      }}
      class={cn('lk-dialog w-[min(350px,calc(100vw-2rem))] p-4', props.class)}
    >
      {props.children}
      {!props.hideCloseButton && (
        <button
          type="button"
          aria-label="Close"
          onClick={() => ctx.onOpenChange(false)}
          class="absolute top-3 right-3 inline-flex size-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)]"
        >
          <X class="size-4" />
        </button>
      )}
    </dialog>
  )
}

/**
 * Dialog header region
 */
export function DialogHeader(props: ComponentProps<'div'>) {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('flex flex-col gap-1.5 pr-6', props.class)}>
      {props.children}
    </div>
  )
}

/**
 * Accessible dialog title bound to aria-labelledby
 */
export function DialogTitle(props: ComponentProps<'h2'>) {
  const ctx = useContext(DialogContext)
  const rest = omit(props, 'class', 'children')
  return (
    <h2 {...rest} id={ctx.titleId} class={cn('text-base font-semibold leading-tight text-[var(--fg)]', props.class)}>
      {props.children}
    </h2>
  )
}

/**
 * Accessible dialog description bound to aria-describedby
 */
export function DialogDescription(props: ComponentProps<'p'>) {
  const ctx = useContext(DialogContext)
  const rest = omit(props, 'class', 'children')
  return (
    <p {...rest} id={ctx.descriptionId} class={cn('text-xs text-[var(--fg-muted)]', props.class)}>
      {props.children}
    </p>
  )
}

/**
 * Dialog action footer row
 */
export function DialogFooter(props: ComponentProps<'div'>) {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('mt-4 flex items-center justify-end gap-2', props.class)}>
      {props.children}
    </div>
  )
}
