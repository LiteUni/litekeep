import type { Placement } from '@floating-ui/dom'
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'

export type FloatingAlign = 'start' | 'center' | 'end'
export type FloatingSide = 'bottom' | 'top'

interface FloatingPositionOptions {
  align?: FloatingAlign
  side?: FloatingSide
  offset?: number
}

const viewportPadding = 8
const minFloatingDimension = 160
const pendingPopovers = new WeakSet<HTMLElement>()

export function showNativePopover(el: HTMLElement, source?: HTMLElement): void {
  if (!el.isConnected) {
    pendingPopovers.add(el)
    queueMicrotask(() => {
      if (pendingPopovers.delete(el) && el.isConnected) {
        showNativePopover(el, source)
      }
    })
    return
  }
  pendingPopovers.delete(el)
  if (typeof el.showPopover === 'function') {
    try {
      if (!el.matches(':popover-open')) {
        el.showPopover(source ? { source } : undefined)
      }
      return
    } catch {
      el.setAttribute('data-popover-fallback-open', 'true')
      el.style.display = 'block'
      return
    }
  }
  el.setAttribute('data-popover-fallback-open', 'true')
  el.style.display = 'block'
}

export function hideNativePopover(el: HTMLElement): void {
  pendingPopovers.delete(el)
  if (typeof el.hidePopover === 'function') {
    try {
      if (el.matches(':popover-open')) {
        el.hidePopover()
      }
    } catch {
      // Fallback cleanup below handles closed state
    }
  }
  el.removeAttribute('data-popover-fallback-open')
  if (typeof el.hidePopover !== 'function') {
    el.style.display = 'none'
  }
}

export function attachOutsidePointerDismiss(
  getPanel: () => HTMLElement | undefined,
  getTrigger: () => HTMLElement | undefined,
  isOpen: () => boolean,
  onDismiss: () => void,
): () => void {
  function handleOutsidePointer(event: PointerEvent): void {
    const panel = getPanel()
    if (!isOpen() || !panel) {
      return
    }
    const target = event.target
    if (!(target instanceof Node)) {
      return
    }
    const trigger = getTrigger()
    if (!panel.contains(target) && (!trigger || !trigger.contains(target))) {
      onDismiss()
    }
  }
  document.addEventListener('pointerdown', handleOutsidePointer)
  return () => {
    document.removeEventListener('pointerdown', handleOutsidePointer)
  }
}

function toPlacement(side: FloatingSide, align: FloatingAlign): Placement {
  return align === 'center' ? side : `${side}-${align}`
}

function getViewportSize(): { width: number; height: number } {
  const viewport = window.visualViewport
  return {
    width: viewport?.width ?? (document.documentElement.clientWidth || window.innerWidth),
    height: viewport?.height ?? (document.documentElement.clientHeight || window.innerHeight),
  }
}

function clampPanelDimension(available: number, viewportSpan: number): number {
  const maxViewportSpan = Math.max(0, Math.floor(viewportSpan) - viewportPadding * 2)
  return Math.max(Math.min(minFloatingDimension, maxViewportSpan), Math.floor(available))
}

async function positionFloatingPanel(
  anchor: HTMLElement,
  panel: HTMLElement,
  options: FloatingPositionOptions,
): Promise<void> {
  const placement = toPlacement(options.side ?? 'bottom', options.align ?? 'start')
  const { x, y } = await computePosition(anchor, panel, {
    strategy: 'fixed',
    placement,
    middleware: [
      offset(options.offset ?? 6),
      flip({ padding: viewportPadding }),
      shift({ padding: viewportPadding }),
      size({
        padding: viewportPadding,
        apply({ availableWidth, availableHeight, elements }) {
          const viewport = getViewportSize()
          elements.floating.style.maxWidth = `${clampPanelDimension(availableWidth, viewport.width)}px`
          elements.floating.style.maxHeight = `${clampPanelDimension(availableHeight, viewport.height)}px`
        },
      }),
      shift({ padding: viewportPadding, crossAxis: true }),
    ],
  })
  panel.style.position = 'fixed'
  panel.style.left = `${Math.max(viewportPadding, Math.round(x))}px`
  panel.style.top = `${Math.max(viewportPadding, Math.round(y))}px`
}

/** Track and position a floating top-layer panel relative to an anchor within viewport bounds */
export function observeFloatingPanel(
  anchor: HTMLElement,
  panel: HTMLElement,
  options: FloatingPositionOptions = {},
): () => void {
  return autoUpdate(anchor, panel, () => {
    void positionFloatingPanel(anchor, panel, options)
  })
}
