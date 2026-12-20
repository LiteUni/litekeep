import { createSignal } from 'solid-js'

const [bulkMode, setBulkMode] = createSignal(false)
const [selectedSet, setSelectedSet] = createSignal<Set<string>>(new Set())

export function isBulkSelectionMode(): boolean {
  return bulkMode() || selectedSet().size > 0
}

export function selectedBookmarkIds(): string[] {
  return Array.from(selectedSet())
}

export function isBookmarkSelected(id: string): boolean {
  return selectedSet().has(id)
}

export function toggleBookmarkSelection(id: string): void {
  setSelectedSet(prev => {
    const next = new Set(prev)
    if (next.has(id)) {
      next.delete(id)
    } else {
      next.add(id)
      setBulkMode(true)
    }
    return next
  })
}

export function selectBookmarks(ids: string[]): void {
  setBulkMode(true)
  setSelectedSet(new Set(ids))
}

export function clearBookmarkSelection(): void {
  setSelectedSet(new Set<string>())
  setBulkMode(false)
}

export function setBulkSelectionMode(enabled: boolean): void {
  setBulkMode(enabled)
  if (!enabled) {
    setSelectedSet(new Set<string>())
  }
}
