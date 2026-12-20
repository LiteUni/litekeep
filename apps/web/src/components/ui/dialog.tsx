import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { X } from '@lucide/solid'
import { createContext, createEffect, createSignal, createUniqueId, omit, Show, untrack, useContext } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { IconButton } from './icon-button'

interface DialogContextValue {
  open: Accessor<boolean>
  setOpen: (next: boolean) => void
  titleId: string
  descriptionId: string
  closeOnBackdropClick: Accessor<boolean>
}

const DialogContext = createContext<DialogContextValue>()

export interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  closeOnBackdropClick?: boolean
  children: JSX.Element
}

export function Dialog(props: DialogProps): JSX.Element {
  const [internalOpen, setInternalOpen] = createSignal(props.defaultOpen ?? false)
  const titleId = createUniqueId()
  const descriptionId = createUniqueId()

  const open = () => (props.open !== undefined ? props.open : internalOpen())
  const closeOnBackdropClick = () => props.closeOnBackdropClick ?? true

  function setOpen(next: boolean): void {
    if (props.open === undefined) {
      setInternalOpen(next)
    }
    props.onOpenChange?.(next)
  }

  return (
    <DialogContext value={{ open, setOpen, titleId, descriptionId, closeOnBackdropClick }}>
      {props.children}
    </DialogContext>
  )
}

async function finishAnimations(el: HTMLElement): Promise<void> {
  if (typeof el.getAnimations !== 'function') {
    return
  }
  const running = el.getAnimations()
  if (running.length === 0) {
    return
  }
  await Promise.allSettled(running.map(async anim => anim.finished))
}

export interface DialogContentProps extends JSX.DialogHtmlAttributes<HTMLDialogElement> {
  showCloseButton?: boolean
  drawer?: boolean
}

export function DialogContent(props: DialogContentProps): JSX.Element {
  const ctx = useContext(DialogContext)
  const { t } = useTranslation()
  const [rendered, setRendered] = createSignal(untrack(() => ctx.open()))
  const [dialogEl, setDialogEl] = createSignal<HTMLDialogElement | undefined>(undefined)
  let pointerDownOutside = false
  let closingInFlight = false
  const rest = omit(props, 'showCloseButton', 'drawer', 'class', 'children')

  function scheduleOpenModal(el: HTMLDialogElement): void {
    const applyOpen = () => {
      if (!untrack(() => ctx.open()) || closingInFlight || !el.isConnected) {
        return
      }
      el.removeAttribute('data-closing')
      if (el.open) {
        return
      }
      if (typeof el.showModal === 'function') {
        try {
          el.showModal()
        } catch {
          el.setAttribute('open', '')
        }
      } else {
        el.setAttribute('open', '')
      }
    }

    if (el.isConnected) {
      applyOpen()
      return
    }
    // Wait until Solid inserts the cloned <dialog> node into the document
    queueMicrotask(applyOpen)
  }

  async function animateClose(el: HTMLDialogElement): Promise<void> {
    if (closingInFlight || (!el.open && !el.hasAttribute('open'))) {
      setDialogEl(undefined)
      setRendered(false)
      return
    }
    closingInFlight = true
    el.setAttribute('data-closing', 'true')
    await finishAnimations(el)
    if (untrack(() => ctx.open())) {
      el.removeAttribute('data-closing')
      closingInFlight = false
      return
    }
    el.removeAttribute('data-closing')
    if (typeof el.close === 'function' && el.open) {
      el.close()
    } else {
      el.removeAttribute('open')
    }
    el.returnValue = ''
    closingInFlight = false
    setDialogEl(undefined)
    setRendered(false)
  }

  createEffect(
    () => ctx.open(),
    isOpen => {
      if (isOpen) {
        closingInFlight = false
        setRendered(true)
        return
      }
      const el = untrack(() => dialogEl())
      if (el) {
        void animateClose(el)
      } else {
        setRendered(false)
      }
    },
  )

  createEffect(
    () => ({ isOpen: ctx.open(), el: dialogEl() }),
    ({ isOpen, el }) => {
      if (isOpen && el) {
        scheduleOpenModal(el)
      }
    },
  )

  function requestClose(): void {
    ctx.setOpen(false)
  }

  function isPointOutsideDialog(el: HTMLDialogElement, clientX: number, clientY: number): boolean {
    const rect = el.getBoundingClientRect()
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
  }

  const extraAttrs = () =>
    ctx.closeOnBackdropClick() ? ({ closedby: 'any' } as Record<string, unknown>) : ({} as Record<string, unknown>)

  return (
    <Show when={rendered()}>
      <dialog
        {...rest}
        {...extraAttrs()}
        ref={el => {
          setDialogEl(el)
        }}
        aria-labelledby={ctx.titleId}
        aria-describedby={ctx.descriptionId}
        onCancel={event => {
          event.preventDefault()
          requestClose()
        }}
        onPointerDown={event => {
          const el = untrack(() => dialogEl())
          if (!ctx.closeOnBackdropClick() || !el || event.target !== el) {
            pointerDownOutside = false
            return
          }
          pointerDownOutside = isPointOutsideDialog(el, event.clientX, event.clientY)
        }}
        onPointerUp={event => {
          const el = untrack(() => dialogEl())
          if (!pointerDownOutside || !el || event.target !== el) {
            pointerDownOutside = false
            return
          }
          const outside = isPointOutsideDialog(el, event.clientX, event.clientY)
          pointerDownOutside = false
          if (outside && ctx.closeOnBackdropClick()) {
            requestClose()
          }
        }}
        class={cn(props.drawer === true ? 'lk-drawer' : 'lk-dialog', props.class)}
      >
        <Show when={props.showCloseButton !== false && props.drawer !== true}>
          <div class="absolute top-3.5 end-3.5">
            <IconButton label={t('actions.close')} size="sm" variant="ghost" onClick={requestClose}>
              <X class="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
        </Show>
        {props.children}
      </dialog>
    </Show>
  )
}

export function DialogHeader(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('flex flex-col gap-1.5 pe-8', props.class)}>
      {props.children}
    </div>
  )
}

export function DialogTitle(props: JSX.HTMLAttributes<HTMLHeadingElement>): JSX.Element {
  const ctx = useContext(DialogContext)
  const rest = omit(props, 'class', 'children')
  return (
    <h2 {...rest} id={ctx.titleId} class={cn('text-lg font-semibold leading-snug text-text', props.class)}>
      {props.children}
    </h2>
  )
}

export function DialogDescription(props: JSX.HTMLAttributes<HTMLParagraphElement>): JSX.Element {
  const ctx = useContext(DialogContext)
  const rest = omit(props, 'class', 'children')
  return (
    <p {...rest} id={ctx.descriptionId} class={cn('text-sm text-text-muted', props.class)}>
      {props.children}
    </p>
  )
}

export function DialogFooter(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', props.class)}>
      {props.children}
    </div>
  )
}
