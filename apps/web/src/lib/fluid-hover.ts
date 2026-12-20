const DEFAULT_SELECTOR = 'a, button, [role="menuitem"], [role="option"]'

/** Track pointer and focus position across grouped interactive items for smooth pill highlights */
export function attachFluidHover(container: HTMLElement, itemSelector = DEFAULT_SELECTOR): () => void {
  if (
    typeof window === 'undefined' ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    return () => undefined
  }

  let activeItem: HTMLElement | null = null

  function measure(el: HTMLElement): void {
    const cRect = container.getBoundingClientRect()
    const iRect = el.getBoundingClientRect()
    const top = iRect.top - cRect.top + container.scrollTop
    const left = iRect.left - cRect.left + container.scrollLeft
    container.style.setProperty('--fh-top', `${top}px`)
    container.style.setProperty('--fh-left', `${left}px`)
    container.style.setProperty('--fh-width', `${iRect.width}px`)
    container.style.setProperty('--fh-height', `${iRect.height}px`)
    container.style.setProperty('--fh-opacity', '1')
  }

  function hide(): void {
    activeItem = null
    container.style.setProperty('--fh-opacity', '0')
  }

  function findItem(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) {
      return null
    }
    const candidate = target.closest(itemSelector)
    if (!(candidate instanceof HTMLElement) || !container.contains(candidate)) {
      return null
    }
    if (candidate.hasAttribute('disabled') || candidate.getAttribute('aria-disabled') === 'true') {
      return null
    }
    return candidate
  }

  function onPointerOver(event: PointerEvent): void {
    const item = findItem(event.target)
    if (item && item !== activeItem) {
      activeItem = item
      measure(item)
    }
  }

  function onPointerLeave(): void {
    hide()
  }

  function onFocusIn(event: FocusEvent): void {
    const item = findItem(event.target)
    if (item) {
      activeItem = item
      measure(item)
    }
  }

  function onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget
    if (!(next instanceof Node) || !container.contains(next)) {
      hide()
    }
  }

  container.addEventListener('pointerover', onPointerOver)
  container.addEventListener('pointerleave', onPointerLeave)
  container.addEventListener('focusin', onFocusIn)
  container.addEventListener('focusout', onFocusOut)

  return () => {
    container.removeEventListener('pointerover', onPointerOver)
    container.removeEventListener('pointerleave', onPointerLeave)
    container.removeEventListener('focusin', onFocusIn)
    container.removeEventListener('focusout', onFocusOut)
  }
}
