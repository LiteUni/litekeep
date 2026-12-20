import type { FloatingAlign, FloatingSide } from './floating'
import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createEffect, createSignal, createUniqueId, omit, onSettled, Show, useContext } from 'solid-js'
import { cn } from '@/lib/cn'
import { attachOutsidePointerDismiss, hideNativePopover, observeFloatingPanel, showNativePopover } from './floating'

interface DropdownContextValue {
  open: Accessor<boolean>
  setOpen: (next: boolean) => void
  menuId: string
  triggerEl: Accessor<HTMLElement | undefined>
  setTriggerEl: (el: HTMLElement | undefined) => void
}

const DropdownContext = createContext<DropdownContextValue>()

export interface DropdownMenuProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: JSX.Element
}

export function DropdownMenu(props: DropdownMenuProps): JSX.Element {
  const [internalOpen, setInternalOpen] = createSignal(false)
  const [triggerEl, setTriggerEl] = createSignal<HTMLElement | undefined>(undefined)
  const menuId = createUniqueId()

  const open = () => (props.open !== undefined ? props.open : internalOpen())

  function setOpen(next: boolean): void {
    if (props.open === undefined) {
      setInternalOpen(next)
    }
    props.onOpenChange?.(next)
  }

  return <DropdownContext value={{ open, setOpen, menuId, triggerEl, setTriggerEl }}>{props.children}</DropdownContext>
}

export interface DropdownMenuTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {}

export function DropdownMenuTrigger(props: DropdownMenuTriggerProps): JSX.Element {
  const ctx = useContext(DropdownContext)
  const rest = omit(props, 'onClick', 'onKeyDown', 'type', 'children')

  return (
    <button
      {...rest}
      ref={el => {
        ctx.setTriggerEl(el)
      }}
      type={props.type ?? 'button'}
      aria-haspopup="menu"
      aria-expanded={ctx.open() ? 'true' : 'false'}
      aria-controls={ctx.menuId}
      onClick={event => {
        const custom = props.onClick
        if (typeof custom === 'function') {
          custom(event)
        }
        ctx.setOpen(!ctx.open())
      }}
      onKeyDown={event => {
        const custom = props.onKeyDown
        if (typeof custom === 'function') {
          custom(event)
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          ctx.setOpen(true)
        }
      }}
    >
      {props.children}
    </button>
  )
}

export interface DropdownMenuContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  align?: FloatingAlign
  side?: FloatingSide
}

export function DropdownMenuContent(props: DropdownMenuContentProps): JSX.Element {
  const ctx = useContext(DropdownContext)
  let menuRef: HTMLDivElement | undefined
  let stopPositioning: (() => void) | undefined
  const rest = omit(props, 'align', 'side', 'class', 'children')

  function clearPositioning(): void {
    stopPositioning?.()
    stopPositioning = undefined
  }

  function focusItem(index: number): void {
    if (!menuRef) {
      return
    }
    const items = Array.from(menuRef.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'))
    if (items.length === 0) {
      return
    }
    const wrapped = (index + items.length) % items.length
    items[wrapped]?.focus()
  }

  createEffect(
    () => ({ isOpen: ctx.open(), trigger: ctx.triggerEl() }),
    ({ isOpen, trigger }) => {
      if (!menuRef) {
        return
      }
      if (isOpen) {
        showNativePopover(menuRef, trigger)
        clearPositioning()
        if (trigger) {
          stopPositioning = observeFloatingPanel(trigger, menuRef, {
            align: props.align ?? 'end',
            side: props.side ?? 'bottom',
          })
        }
        queueMicrotask(() => {
          focusItem(0)
        })
      } else {
        clearPositioning()
        hideNativePopover(menuRef)
      }
    },
  )

  onSettled(() => {
    const offOutside = attachOutsidePointerDismiss(
      () => menuRef,
      ctx.triggerEl,
      ctx.open,
      () => ctx.setOpen(false),
    )
    return () => {
      clearPositioning()
      offOutside()
    }
  })

  function handleMenuKeyDown(event: KeyboardEvent & { currentTarget: HTMLDivElement; target: Element }): void {
    if (!menuRef) {
      return
    }
    const items = Array.from(menuRef.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'))
    const currentIndex = items.findIndex(item => item === document.activeElement)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusItem(currentIndex < 0 ? 0 : currentIndex + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusItem(currentIndex < 0 ? items.length - 1 : currentIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusItem(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusItem(items.length - 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      ctx.setOpen(false)
      ctx.triggerEl()?.focus()
    }
  }

  return (
    <div
      {...rest}
      id={ctx.menuId}
      ref={el => {
        menuRef = el
      }}
      popover="auto"
      role="menu"
      onKeyDown={handleMenuKeyDown}
      onToggle={event => {
        const next = (event as ToggleEvent).newState === 'open'
        if (next !== ctx.open()) {
          ctx.setOpen(next)
        }
      }}
      class={cn('lk-popover lk-dropdown-panel', props.class)}
    >
      <Show when={ctx.open()}>{props.children}</Show>
    </div>
  )
}

export interface DropdownMenuItemProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  destructive?: boolean
  closeOnSelect?: boolean
}

export function DropdownMenuItem(props: DropdownMenuItemProps): JSX.Element {
  const ctx = useContext(DropdownContext)
  const rest = omit(props, 'destructive', 'closeOnSelect', 'class', 'children', 'onClick')

  return (
    <button
      {...rest}
      type="button"
      role="menuitem"
      onClick={event => {
        const custom = props.onClick
        if (typeof custom === 'function') {
          custom(event)
        }
        if (!event.defaultPrevented && props.closeOnSelect !== false) {
          ctx.setOpen(false)
        }
      }}
      class={cn(
        'flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-start text-sm transition-colors focus:outline-none focus-visible:bg-surface-hover hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50',
        props.destructive === true ? 'text-danger hover:bg-danger-soft' : 'text-text',
        props.class,
      )}
    >
      {props.children}
    </button>
  )
}

export function DropdownMenuSeparator(props: { class?: string }): JSX.Element {
  return <div role="separator" class={cn('my-1 h-px bg-border', props.class)} />
}

export function DropdownMenuLabel(props: { children: JSX.Element; class?: string }): JSX.Element {
  return <div class={cn('px-2.5 py-1 text-xs font-semibold text-text-muted', props.class)}>{props.children}</div>
}
