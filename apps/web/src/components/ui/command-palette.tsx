import type { JSX } from '@solidjs/web'
import { Search } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { cn } from '@/lib/cn'
import { Dialog, DialogContent } from './dialog'
import { Kbd } from './kbd'

export interface CommandItem {
  id: string
  label: string
  group?: string
  keywords?: string[]
  hint?: string
  shortcut?: string[]
  icon?: JSX.Element
  onSelect: () => void
}

export interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: CommandItem[]
  placeholder?: string
  emptyMessage?: string
}

interface CommandGroup {
  name: string
  items: CommandItem[]
}

export function CommandPalette(props: CommandPaletteProps): JSX.Element {
  const [query, setQuery] = createSignal('')
  const [activeIndex, setActiveIndex] = createSignal(0)
  let inputRef: HTMLInputElement | undefined

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase()
    if (q.length === 0) {
      return props.items
    }
    return props.items.filter(item => {
      if (item.label.toLowerCase().includes(q)) {
        return true
      }
      if (item.hint !== undefined && item.hint.toLowerCase().includes(q)) {
        return true
      }
      return item.keywords?.some(kw => kw.toLowerCase().includes(q)) ?? false
    })
  })

  const grouped = createMemo<CommandGroup[]>(() => {
    const buckets = new Map<string, CommandItem[]>()
    for (const item of filtered()) {
      const groupName = item.group ?? ''
      const list = buckets.get(groupName)
      if (list) {
        list.push(item)
      } else {
        buckets.set(groupName, [item])
      }
    }
    return Array.from(buckets.entries()).map(([name, items]) => ({ name, items }))
  })

  createEffect(
    () => props.open,
    isOpen => {
      if (isOpen) {
        setQuery('')
        setActiveIndex(0)
        queueMicrotask(() => inputRef?.focus())
      }
    },
  )

  createEffect(
    () => filtered().length,
    () => {
      setActiveIndex(0)
    },
  )

  function selectItem(item: CommandItem): void {
    props.onOpenChange(false)
    item.onSelect()
  }

  function handleKeyDown(event: KeyboardEvent): void {
    const list = filtered()
    if (list.length === 0) {
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(prev => (prev + 1) % list.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(prev => (prev - 1 + list.length) % list.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const selected = list.at(activeIndex())
      if (selected !== undefined) {
        selectItem(selected)
      }
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent showCloseButton={false} class="max-w-xl p-0 overflow-hidden">
        <div class="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search class="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <input
            ref={el => {
              inputRef = el
            }}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            value={query()}
            placeholder={props.placeholder ?? 'Type a command or search...'}
            onInput={event => setQuery(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            class="h-8 w-full bg-transparent text-sm text-text placeholder:text-text-subtle focus:outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>

        <div role="listbox" class="max-h-80 overflow-y-auto p-2">
          <Show
            when={filtered().length > 0}
            fallback={
              <p class="px-3 py-8 text-center text-sm text-text-muted">
                {props.emptyMessage ?? 'No matching commands'}
              </p>
            }
          >
            <For each={grouped()}>
              {group => (
                <div class="mb-2 last:mb-0">
                  <Show when={group.name.length > 0}>
                    <div class="px-2.5 py-1 text-xs font-semibold text-text-subtle">{group.name}</div>
                  </Show>
                  <For each={group.items}>
                    {item => {
                      const flatIndex = () => filtered().findIndex(entry => entry.id === item.id)
                      const isActive = () => flatIndex() === activeIndex()
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={isActive() ? 'true' : 'false'}
                          onPointerMove={() => {
                            setActiveIndex(flatIndex())
                          }}
                          onClick={() => selectItem(item)}
                          class={cn(
                            'flex w-full items-center justify-between gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-start text-sm transition-colors',
                            isActive() ? 'bg-surface-hover text-text' : 'text-text-muted hover:bg-surface-hover/60',
                          )}
                        >
                          <span class="flex min-w-0 items-center gap-2.5">
                            <Show when={item.icon}>{icon => <span class="shrink-0">{icon()}</span>}</Show>
                            <span class="truncate font-medium text-text">{item.label}</span>
                            <Show when={item.hint}>
                              {hint => <span class="truncate text-xs text-text-subtle">{hint()}</span>}
                            </Show>
                          </span>
                          <Show when={item.shortcut !== undefined && item.shortcut.length > 0}>
                            <Kbd keys={item.shortcut} />
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              )}
            </For>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}
