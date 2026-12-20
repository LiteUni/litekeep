import type { FloatingAlign, FloatingSide } from './floating'
import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createEffect, createSignal, createUniqueId, omit, onSettled, Show, useContext } from 'solid-js'
import { cn } from '@/lib/cn'
import { attachOutsidePointerDismiss, hideNativePopover, observeFloatingPanel, showNativePopover } from './floating'

interface PopoverContextValue {
  open: Accessor<boolean>
  setOpen: (next: boolean) => void
  popoverId: string
  setTriggerEl: (el: HTMLElement | undefined) => void
  triggerEl: Accessor<HTMLElement | undefined>
}

const PopoverContext = createContext<PopoverContextValue>()

export interface PopoverProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children: JSX.Element
}

export function Popover(props: PopoverProps): JSX.Element {
  const [internalOpen, setInternalOpen] = createSignal(props.defaultOpen ?? false)
  const [triggerEl, setTriggerEl] = createSignal<HTMLElement | undefined>(undefined)
  const popoverId = createUniqueId()

  const open = () => (props.open !== undefined ? props.open : internalOpen())

  function setOpen(next: boolean): void {
    if (props.open === undefined) {
      setInternalOpen(next)
    }
    props.onOpenChange?.(next)
  }

  return <PopoverContext value={{ open, setOpen, popoverId, setTriggerEl, triggerEl }}>{props.children}</PopoverContext>
}

export interface PopoverTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {}

export function PopoverTrigger(props: PopoverTriggerProps): JSX.Element {
  const ctx = useContext(PopoverContext)
  const rest = omit(props, 'onClick', 'type', 'children')

  return (
    <button
      {...rest}
      ref={el => {
        ctx.setTriggerEl(el)
      }}
      type={props.type ?? 'button'}
      aria-haspopup="dialog"
      aria-expanded={ctx.open() ? 'true' : 'false'}
      aria-controls={ctx.popoverId}
      onClick={event => {
        const custom = props.onClick
        if (typeof custom === 'function') {
          custom(event)
        }
        ctx.setOpen(!ctx.open())
      }}
    >
      {props.children}
    </button>
  )
}

export interface PopoverContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  align?: FloatingAlign
  side?: FloatingSide
  offset?: number
}

export function PopoverContent(props: PopoverContentProps): JSX.Element {
  const ctx = useContext(PopoverContext)
  let panelRef: HTMLDivElement | undefined
  let stopPositioning: (() => void) | undefined
  const rest = omit(props, 'align', 'side', 'offset', 'class', 'children')

  function clearPositioning(): void {
    stopPositioning?.()
    stopPositioning = undefined
  }

  createEffect(
    () => ({ isOpen: ctx.open(), trigger: ctx.triggerEl() }),
    ({ isOpen, trigger }) => {
      if (!panelRef) {
        return
      }
      if (isOpen) {
        showNativePopover(panelRef, trigger)
        clearPositioning()
        if (trigger) {
          stopPositioning = observeFloatingPanel(trigger, panelRef, {
            align: props.align,
            side: props.side,
            offset: props.offset,
          })
        }
      } else {
        clearPositioning()
        hideNativePopover(panelRef)
      }
    },
  )

  onSettled(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && ctx.open()) {
        ctx.setOpen(false)
        ctx.triggerEl()?.focus()
      }
    }

    const offOutside = attachOutsidePointerDismiss(
      () => panelRef,
      ctx.triggerEl,
      ctx.open,
      () => ctx.setOpen(false),
    )
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      clearPositioning()
      offOutside()
      document.removeEventListener('keydown', handleKeyDown)
    }
  })

  return (
    <div
      {...rest}
      id={ctx.popoverId}
      ref={el => {
        panelRef = el
      }}
      popover="auto"
      onToggle={event => {
        const next = (event as ToggleEvent).newState === 'open'
        if (next !== ctx.open()) {
          ctx.setOpen(next)
        }
      }}
      class={cn('lk-popover lk-popover-panel', props.class)}
    >
      <Show when={ctx.open()}>{props.children}</Show>
    </div>
  )
}
