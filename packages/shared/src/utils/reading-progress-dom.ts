/// <reference lib="dom" />

/**
 * Reading Progress Utilities
 *
 * Functions for reading position tracking in web contexts.
 * Includes text normalization, position calculation, scroll restoration,
 * and Radix ScrollArea detection.
 */

/**
 * Reading position data including offset, anchor text for verification, and percentage.
 */
export interface ReadingPosition {
  offset: number
  anchor: string
  percent: number
}

const PARAGRAPH_SELECTORS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote']

const PARAGRAPH_SELECTOR_STRING = PARAGRAPH_SELECTORS.join(', ')

/**
 * Maximum length of anchor text extracted from paragraphs.
 * Used for position verification when restoring reading progress.
 */
export const ANCHOR_TEXT_MAX_LENGTH = 50

/** Threshold in pixels for detecting "scrolled to bottom" */
const SCROLL_BOTTOM_THRESHOLD = 5

/** Minimum interval between scroll position updates (milliseconds) */
export const SCROLL_THROTTLE_MS = 150

/**
 * Scroll position info for determining if user is at bottom of content.
 */
interface ScrollInfo {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/**
 * Normalizes text by collapsing all whitespace to single spaces and trimming.
 * This ensures consistent character counting regardless of HTML formatting.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/[\n\r\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Returns the normalized length of text for consistent offset calculation.
 */
export function normalizeTextLength(text: string): number {
  return normalizeText(text).length
}

/**
 * Finds the nearest scrollable ancestor of an element.
 * Handles both standard overflow-based scrolling, Radix ScrollArea components,
 * and window-level scrolling (falls back to document.documentElement).
 */
export function findScrollableParent(element: HTMLElement): HTMLElement {
  let current: HTMLElement | null = element.parentElement

  while (current) {
    const style = getComputedStyle(current)
    const overflowY = style.overflowY
    const isOverflowScrollable = overflowY === 'auto' || overflowY === 'scroll'
    // Check for Radix ScrollArea viewport (uses data attribute for scrolling)
    const isRadixViewport = current.hasAttribute('data-radix-scroll-area-viewport')

    const isCandidate = isOverflowScrollable || isRadixViewport
    const hasScrollContent = current.scrollHeight > current.clientHeight

    if (isCandidate && hasScrollContent) {
      return current
    }
    current = current.parentElement
  }

  // Fall back to document.documentElement for window-level scrolling
  return document.documentElement
}

/**
 * Calculates the text offset of the paragraph at the top of the viewport.
 * Finds the paragraph whose top edge is at or near the top of the visible area.
 * Returns offset, anchor text for position verification, and percentage through the document.
 *
 * Handles nested scrolling with Radix ScrollArea detection.
 * Returns 100% when scrolled to the bottom of the document.
 */
export function getReadingPosition(container: HTMLElement): ReadingPosition | null {
  // Find the scrollable parent to get the correct viewport reference
  const scrollParent = findScrollableParent(container)
  const isWindowScroll = scrollParent === document.documentElement

  // Build scroll info for 100% detection
  const scrollInfo: ScrollInfo = {
    scrollTop: isWindowScroll ? window.scrollY : scrollParent.scrollTop,
    scrollHeight: isWindowScroll ? document.body.scrollHeight : scrollParent.scrollHeight,
    clientHeight: isWindowScroll ? window.innerHeight : scrollParent.clientHeight,
  }

  // For window-level scrolling, viewport top is 0; for container scrolling, use container's top
  const viewportTop = isWindowScroll ? 0 : scrollParent.getBoundingClientRect().top

  return getReadingPositionWithViewport(container, viewportTop, scrollInfo)
}

function findTopParagraph(paragraphs: Element[], viewportTop: number): Element | null {
  for (const paragraph of paragraphs) {
    if ((paragraph.textContent?.trim() ?? '') === '') {
      continue
    }
    const rect = paragraph.getBoundingClientRect()
    if (rect.top >= viewportTop || (rect.top < viewportTop && rect.bottom > viewportTop)) {
      return paragraph
    }
  }
  return null
}

function getParagraphOffset(container: HTMLElement, targetParagraph: Element): number | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null)
  let offset = 0
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (targetParagraph.contains(node)) {
      return offset
    }
    offset += normalizeTextLength(node.textContent ?? '')
  }
  return null
}

/**
 * Calculates the text offset of the paragraph at the top of the viewport.
 * Takes explicit viewport top position and optional scroll info for bottom detection.
 */
function getReadingPositionWithViewport(
  container: HTMLElement,
  viewportTop: number,
  scrollInfo?: ScrollInfo,
): ReadingPosition | null {
  const paragraphs = Array.from(container.querySelectorAll(PARAGRAPH_SELECTOR_STRING))
  if (paragraphs.length === 0) return null

  const totalLength = normalizeTextLength(container.textContent ?? '')

  if (scrollInfo) {
    const { scrollTop, scrollHeight, clientHeight } = scrollInfo
    if (scrollTop + clientHeight >= scrollHeight - SCROLL_BOTTOM_THRESHOLD) {
      const lastParagraph = paragraphs[paragraphs.length - 1]
      const anchor = normalizeText(lastParagraph.textContent ?? '').slice(0, ANCHOR_TEXT_MAX_LENGTH)
      return { offset: totalLength, anchor, percent: 100 }
    }
  }

  const topParagraph = findTopParagraph(paragraphs, viewportTop)
  if (!topParagraph) return null

  const offset = getParagraphOffset(container, topParagraph)
  if (offset === null) return null

  const anchor = normalizeText(topParagraph.textContent ?? '').slice(0, ANCHOR_TEXT_MAX_LENGTH)
  const percent = totalLength > 0 ? Math.min(100, Math.max(0, Math.round((offset / totalLength) * 100))) : 0
  return { offset, anchor, percent }
}

function findParagraphByAnchor(container: HTMLElement, anchor: string): Element | null {
  const paragraphs = Array.from(container.querySelectorAll(PARAGRAPH_SELECTOR_STRING))
  let fuzzyMatch: Element | null = null
  const anchorPrefix = anchor.slice(0, 20)

  for (const paragraph of paragraphs) {
    const paragraphAnchor = normalizeText(paragraph.textContent ?? '').slice(0, ANCHOR_TEXT_MAX_LENGTH)
    if (paragraphAnchor === anchor) {
      return paragraph
    }
    if (!fuzzyMatch && anchor.length >= 20 && paragraphAnchor.startsWith(anchorPrefix)) {
      fuzzyMatch = paragraph
    }
  }
  return fuzzyMatch
}

function findElementAtOffset(container: HTMLElement, offset: number): HTMLElement | null {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null)
  let currentOffset = 0
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const nodeLength = normalizeTextLength(node.textContent ?? '')
    if (nodeLength === 0) {
      continue
    }
    if (currentOffset + nodeLength >= offset) {
      let targetElement: HTMLElement | null = node.parentElement
      while (targetElement && targetElement !== container) {
        if (PARAGRAPH_SELECTORS.includes(targetElement.tagName.toLowerCase())) {
          return targetElement
        }
        targetElement = targetElement.parentElement
      }
      return node.parentElement
    }
    currentOffset += nodeLength
  }
  return null
}

/**
 * Scrolls to the position in the content corresponding to the given text offset.
 * Uses anchor text for verification when available, falling back to offset-based lookup.
 */
export function scrollToReadingPosition(
  container: HTMLElement,
  offset: number,
  behavior: ScrollBehavior = 'smooth',
  anchor?: string | null,
): boolean {
  if (offset <= 0) return false

  if (anchor !== null && anchor !== undefined && anchor !== '') {
    const matchedParagraph = findParagraphByAnchor(container, anchor)
    if (matchedParagraph) {
      matchedParagraph.scrollIntoView({ behavior, block: 'start' })
      return true
    }
  }

  const targetElement = findElementAtOffset(container, offset)
  if (!targetElement) return false
  targetElement.scrollIntoView({ behavior, block: 'start' })
  return true
}
