import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { ZBookmarkListTreeNode } from '@liteuni/litekeep-shared/utils/list-utils'
import { listsToTree } from '@liteuni/litekeep-shared/utils/list-utils'
import { Check, ChevronsUpDown, Folder } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { cn } from '../../lib/cn'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '../ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'

export interface ListsSelectorProps {
  allLists: ZBookmarkList[]
  memberListIds: string[]
  onToggleList: (listId: string, isMember: boolean) => Promise<void>
}

interface IndentedListItem {
  list: ZBookmarkList
  depth: number
}

function flattenListTree(nodes: ZBookmarkListTreeNode[], depth = 0): IndentedListItem[] {
  const result: IndentedListItem[] = []
  for (const node of nodes) {
    result.push({ list: node.item, depth })
    if (node.children.length > 0) {
      result.push(...flattenListTree(node.children, depth + 1))
    }
  }
  return result
}

/**
 * Hierarchical picker for assigning a bookmark to manual lists
 */
export function ListsSelector(props: ListsSelectorProps) {
  const [open, setOpen] = createSignal(false)
  const [search, setSearch] = createSignal('')
  const [pendingId, setPendingId] = createSignal<string | null>(null)

  const memberSet = createMemo(() => new Set(props.memberListIds))

  const orderedLists = createMemo(() => {
    const manualLists = props.allLists.filter(list => list.type === 'manual' && list.userRole !== 'viewer')
    const { root } = listsToTree(manualLists)
    return flattenListTree(Object.values(root))
  })

  const filteredLists = createMemo(() => {
    const query = search().trim().toLowerCase()
    if (query === '') return orderedLists()
    return orderedLists().filter(entry => entry.list.name.toLowerCase().includes(query))
  })

  const handleToggle = async (listId: string) => {
    if (pendingId() !== null) return
    setPendingId(listId)
    try {
      await props.onToggleList(listId, memberSet().has(listId))
    } finally {
      setPendingId(null)
    }
  }

  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Add to list"
        class={cn(
          'flex h-8 w-full items-center justify-between rounded-[var(--radius-md)] border border-[var(--border-strong)]',
          'bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)]',
        )}
      >
        <span class="inline-flex items-center gap-1.5">
          <Folder class="size-3.5" aria-hidden="true" />
          Manage lists...
        </span>
        <ChevronsUpDown class="size-3.5 opacity-60" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent matchTriggerWidth>
        <Command search={search()} onSearchChange={setSearch}>
          <CommandInput placeholder="Search lists..." />
          <CommandList>
            <Show when={filteredLists().length === 0}>
              <CommandEmpty>No lists available</CommandEmpty>
            </Show>
            <For each={filteredLists()}>
              {entry => {
                const isMember = () => memberSet().has(entry.list.id)
                return (
                  <CommandItem
                    selected={isMember()}
                    disabled={pendingId() === entry.list.id}
                    onSelect={() => void handleToggle(entry.list.id)}
                  >
                    <span
                      style={{ 'padding-left': `${Math.min(entry.depth, 4) * 12}px` }}
                      class="flex min-w-0 flex-1 items-center gap-1.5"
                    >
                      <span aria-hidden="true">{entry.list.icon}</span>
                      <span class="truncate">{entry.list.name}</span>
                    </span>
                    <Show when={isMember()}>
                      <Check class="size-3.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                    </Show>
                  </CommandItem>
                )
              }}
            </For>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
