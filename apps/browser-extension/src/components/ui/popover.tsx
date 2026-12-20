import type { ComponentProps } from '@solidjs/web'
import type { ParentProps } from 'solid-js'
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import {
  createContext,
  createEffect,
  createSignal,
  createUniqueId,
  onCleanup,
  omit,
  untrack,
  useContext,
} from 'solid-js'
import { cn } from '../../lib/cn'

interface PopoverContextValue {
  open: () => boolean
  setOpen: (next: boolean) => void
  triggerEl: () => HTMLElement | undefined
  setTriggerEl: (el: HTMLElement | undefined) => void
  popoverId: string
}

const PopoverContext = createContext<PopoverContextValue>()

export interface PopoverProps extends ParentProps {
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * Native top-layer popover state root
 */
export function Popover(props: PopoverProps) {
  const [internalOpen, setInternalOpen] = createSignal(false)
  const [triggerEl, setTriggerEl] = createSignal<HTMLElement | undefined>(undefined)
  const popoverId = createUniqueId()

  const isControlled = () => props.open !== undefined
  const open = () => (isControlled() ? Boolean(props.open) : internalOpen())
  const setOpen = (next: boolean) => {
    if (!isControlled()) {
      setInternalOpen(next)
    }
    props.onOpenChange?.(next)
  }

  return <PopoverContext value={{ open, setOpen, triggerEl, setTriggerEl, popoverId }}>{props.children}</PopoverContext>
}

/**
 * Trigger button toggling the native popover
 */
export function PopoverTrigger(props: ComponentProps<'button'>) {
  const ctx = useContext(PopoverContext)
  const rest = omit(props, 'class', 'children', 'onClick')

  return (
    <button
      {...rest}
      type="button"
      ref={el => ctx.setTriggerEl(el)}
      aria-expanded={ctx.open() ? 'true' : 'false'}
      aria-controls={ctx.popoverId}
      onClick={e => {
        if (typeof props.onClick === 'function') {
          props.onClick(e)
        }
        ctx.setOpen(!ctx.open())
      }}
      class={props.class}
    >
      {props.children}
    </button>
  )
}

export interface PopoverContentProps extends ComponentProps<'div'> {
  matchTriggerWidth?: boolean
}

/**
 * Top-layer popover panel positioned relative to its trigger
 */
export function PopoverContent(props: PopoverContentProps) {
  const ctx = useContext(PopoverContext)
  const rest = omit(props, 'class', 'children', 'matchTriggerWidth', 'style')
  let panelEl: HTMLDivElement | undefined
  let stopAutoUpdate: (() => void) | undefined

  const stopPositioning = () => {
    stopAutoUpdate?.()
    stopAutoUpdate = undefined
  }

  const positionPopover = () => {
    const trigger = untrack(ctx.triggerEl)
    if (!panelEl || !trigger) return
    void computePosition(trigger, panelEl, {
      placement: 'bottom-start',
      strategy: 'fixed',
      middleware: [
        offset(6),
        flip({ padding: 8 }),
        shift({ padding: 8 }),
        size({
          padding: 8,
          apply({ rects, elements }) {
            if (props.matchTriggerWidth) {
              elements.floating.style.width = `${rects.reference.width}px`
            } else {
              elements.floating.style.minWidth = `${Math.max(rects.reference.width, 240)}px`
            }
          },
        }),
      ],
    }).then(({ x, y }) => {
      if (panelEl) {
        panelEl.style.left = `${x}px`
        panelEl.style.top = `${y}px`
      }
    })
  }

  createEffect(ctx.open, isOpen => {
    stopPositioning()
    if (!panelEl) return
    if (isOpen) {
      if (!panelEl.matches(':popover-open')) {
        panelEl.showPopover()
      }
      const trigger = untrack(ctx.triggerEl)
      if (trigger) {
        stopAutoUpdate = autoUpdate(trigger, panelEl, positionPopover)
      }
      return
    }
    if (panelEl.matches(':popover-open')) {
      panelEl.hidePopover()
    }
  })

  onCleanup(() => {
    stopPositioning()
    if (panelEl?.matches(':popover-open')) {
      panelEl.hidePopover()
    }
  })

  return (
    <div
      {...rest}
      ref={el => {
        panelEl = el
      }}
      id={ctx.popoverId}
      popover="auto"
      data-open={ctx.open() ? 'true' : 'false'}
      onToggle={e => {
        const next = e.newState === 'open'
        if (next !== ctx.open()) {
          ctx.setOpen(next)
        }
      }}
      class={cn(
        'lk-popover fixed inset-auto m-0 z-50 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0 text-[var(--fg)] shadow-[var(--shadow-popover)]',
        props.class,
      )}
    >
      {props.children}
    </div>
  )
}
