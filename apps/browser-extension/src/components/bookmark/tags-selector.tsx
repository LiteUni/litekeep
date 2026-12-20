import type { ApiTag } from '../../api/client'
import { ChevronsUpDown, Plus, Tag } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { cn } from '../../lib/cn'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'

export interface TagsSelectorProps {
  availableTags: ApiTag[]
  attachedTagIds: string[]
  onAttachTag: (input: { tagId?: string; tagName?: string }) => Promise<void>
}

/**
 * Searchable tag picker with inline creation of new tags
 */
export function TagsSelector(props: TagsSelectorProps) {
  const [open, setOpen] = createSignal(false)
  const [search, setSearch] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)

  const attachedSet = createMemo(() => new Set(props.attachedTagIds))

  const filteredTags = createMemo(() => {
    const query = search().trim().toLowerCase()
    const attached = attachedSet()
    return props.availableTags.filter(tag => {
      if (attached.has(tag.id)) return false
      if (query === '') return true
      return tag.name.toLowerCase().includes(query)
    })
  })

  const canCreateNew = createMemo(() => {
    const query = search().trim()
    if (query === '') return false
    return !props.availableTags.some(tag => tag.name.toLowerCase() === query.toLowerCase())
  })

  const handleSelect = async (input: { tagId?: string; tagName?: string }) => {
    if (submitting()) return
    setSubmitting(true)
    try {
      await props.onAttachTag(input)
      setSearch('')
      setOpen(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Add tag"
        class={cn(
          'flex h-8 w-full items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-strong)]',
          'bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)]',
        )}
      >
        <span class="inline-flex items-center gap-1.5">
          <Tag class="size-3.5" aria-hidden="true" />
          Add tag...
        </span>
        <ChevronsUpDown class="size-3.5 opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent matchTriggerWidth>
        <Command search={search()} onSearchChange={setSearch}>
          <CommandInput placeholder="Search or create tag..." />
          <CommandList>
            <Show when={filteredTags().length === 0 && !canCreateNew()}>
              <CommandEmpty>No matching tags</CommandEmpty>
            </Show>
            <Show when={canCreateNew()}>
              <CommandGroup heading="Create">
                <CommandItem onSelect={() => void handleSelect({ tagName: search().trim() })}>
                  <Plus class="size-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>Create "{search().trim()}"</span>
                </CommandItem>
              </CommandGroup>
            </Show>
            <Show when={filteredTags().length > 0}>
              <CommandGroup heading="Tags">
                <For each={filteredTags()}>
                  {tag => (
                    <CommandItem onSelect={() => void handleSelect({ tagId: tag.id })}>
                      <span class="truncate">{tag.name}</span>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
