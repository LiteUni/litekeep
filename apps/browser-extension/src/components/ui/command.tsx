import type { ComponentProps } from '@solidjs/web'
import { Search } from '@lucide/solid'
import { Show, createContext, createSignal, omit, useContext } from 'solid-js'
import { cn } from '../../lib/cn'

interface CommandContextValue {
  search: () => string
  setSearch: (value: string) => void
}

const CommandContext = createContext<CommandContextValue>()

export interface CommandProps extends ComponentProps<'div'> {
  search?: string
  onSearchChange?: (value: string) => void
}

/**
 * Filterable command palette container for lists and tag pickers
 */
export function Command(props: CommandProps) {
  const [internalSearch, setInternalSearch] = createSignal('')
  const rest = omit(props, 'search', 'onSearchChange', 'class', 'children')

  const isControlled = () => props.search !== undefined
  const search = () => (isControlled() ? (props.search ?? '') : internalSearch())
  const setSearch = (value: string) => {
    if (!isControlled()) {
      setInternalSearch(value)
    }
    props.onSearchChange?.(value)
  }

  return (
    <CommandContext value={{ search, setSearch }}>
      <div {...rest} class={cn('flex w-full flex-col overflow-hidden rounded-[var(--radius-md)]', props.class)}>
        {props.children}
      </div>
    </CommandContext>
  )
}

export interface CommandInputProps extends Omit<ComponentProps<'input'>, 'onInput'> {
  onValueChange?: (value: string) => void
}

/**
 * Search input wired to Command filter state
 */
export function CommandInput(props: CommandInputProps) {
  const ctx = useContext(CommandContext)
  const rest = omit(props, 'class', 'onValueChange', 'value')

  return (
    <div class="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
      <Search class="size-3.5 shrink-0 text-[var(--fg-subtle)]" aria-hidden="true" />
      <input
        {...rest}
        type="text"
        value={ctx.search()}
        onInput={e => {
          const next = e.currentTarget.value
          ctx.setSearch(next)
          props.onValueChange?.(next)
        }}
        class={cn(
          'w-full bg-transparent text-sm text-[var(--fg)] placeholder:text-[var(--fg-subtle)] focus:outline-none',
          props.class,
        )}
      />
    </div>
  )
}

/**
 * Scrollable option container inside Command
 */
export function CommandList(props: ComponentProps<'div'>) {
  const rest = omit(props, 'class', 'children')

  return (
    <div {...rest} role="listbox" class={cn('max-h-48 overflow-y-auto p-1', props.class)}>
      {props.children}
    </div>
  )
}

/**
 * Empty state row displayed when no items match search
 */
export function CommandEmpty(props: ComponentProps<'div'>) {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('px-3 py-4 text-center text-xs text-[var(--fg-subtle)]', props.class)}>
      {props.children}
    </div>
  )
}

/**
 * Group wrapper with optional heading inside CommandList
 */
export function CommandGroup(props: ComponentProps<'div'> & { heading?: string }) {
  const rest = omit(props, 'class', 'children', 'heading')
  return (
    <div {...rest} role="group" class={cn('space-y-0.5 py-1', props.class)}>
      <Show when={props.heading}>
        <div class="px-2 py-1 text-[11px] font-medium text-[var(--fg-subtle)]">{props.heading}</div>
      </Show>
      {props.children}
    </div>
  )
}

export interface CommandItemProps extends Omit<ComponentProps<'button'>, 'onSelect'> {
  onSelect?: () => void
  selected?: boolean
}

/**
 * Selectable option item inside CommandList
 */
export function CommandItem(props: CommandItemProps) {
  const rest = omit(props, 'class', 'children', 'onSelect', 'selected', 'onClick')

  return (
    <button
      {...rest}
      type="button"
      role="option"
      aria-selected={props.selected ? 'true' : 'false'}
      onClick={e => {
        if (typeof props.onClick === 'function') {
          props.onClick(e)
        }
        props.onSelect?.()
      }}
      class={cn(
        'flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs text-[var(--fg)]',
        'hover:bg-[var(--hover)] active:bg-[var(--active)] focus-visible:bg-[var(--hover)] focus-visible:outline-none',
        props.selected ? 'bg-[var(--bg-subtle)] font-medium' : '',
        props.class,
      )}
    >
      {props.children}
    </button>
  )
}
