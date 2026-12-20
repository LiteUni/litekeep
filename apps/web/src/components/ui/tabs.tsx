import type { JSX } from '@solidjs/web'
import type { Accessor } from 'solid-js'
import { createContext, createSignal, createUniqueId, omit, Show, useContext } from 'solid-js'
import { cn } from '@/lib/cn'

interface TabsContextValue {
  activeValue: Accessor<string>
  setActiveValue: (next: string) => void
  baseId: string
}

const TabsContext = createContext<TabsContextValue>()

export interface TabsProps {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  class?: string
  children: JSX.Element
}

export function Tabs(props: TabsProps): JSX.Element {
  const [internal, setInternal] = createSignal(props.defaultValue ?? '')
  const baseId = createUniqueId()

  const activeValue = () => (props.value !== undefined ? props.value : internal())

  function setActiveValue(next: string): void {
    if (props.value === undefined) {
      setInternal(next)
    }
    props.onValueChange?.(next)
  }

  return (
    <TabsContext value={{ activeValue, setActiveValue, baseId }}>
      <div class={cn('w-full', props.class)}>{props.children}</div>
    </TabsContext>
  )
}

export function TabList(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children', 'onKeyDown')
  let listRef: HTMLDivElement | undefined

  function handleKeyDown(event: KeyboardEvent & { currentTarget: HTMLDivElement; target: Element }): void {
    const custom = props.onKeyDown
    if (typeof custom === 'function') {
      custom(event)
    }
    if (!listRef) {
      return
    }
    const tabs = Array.from(listRef.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'))
    if (tabs.length === 0) {
      return
    }
    const currentIndex = tabs.findIndex(el => el === document.activeElement)
    let nextIndex: number

    if (event.key === 'ArrowRight') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % tabs.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = currentIndex < 0 ? tabs.length - 1 : (currentIndex - 1 + tabs.length) % tabs.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1
    } else {
      return
    }

    event.preventDefault()
    const target = tabs.at(nextIndex)
    if (target !== undefined) {
      target.focus()
      target.click()
    }
  }

  return (
    <div
      {...rest}
      ref={el => {
        listRef = el
      }}
      role="tablist"
      onKeyDown={handleKeyDown}
      class={cn(
        'inline-flex items-center gap-1 rounded-[var(--radius-lg)] border border-border bg-surface-muted p-1',
        props.class,
      )}
    >
      {props.children}
    </div>
  )
}

export interface TabTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string
}

export function TabTrigger(props: TabTriggerProps): JSX.Element {
  const ctx = useContext(TabsContext)
  const rest = omit(props, 'value', 'class', 'children', 'onClick')
  const selected = () => ctx.activeValue() === props.value

  return (
    <button
      {...rest}
      id={`${ctx.baseId}-tab-${props.value}`}
      type="button"
      role="tab"
      aria-selected={selected() ? 'true' : 'false'}
      aria-controls={`${ctx.baseId}-panel-${props.value}`}
      tabindex={selected() ? 0 : -1}
      onClick={event => {
        const custom = props.onClick
        if (typeof custom === 'function') {
          custom(event)
        }
        if (props.disabled !== true) {
          ctx.setActiveValue(props.value)
        }
      }}
      class={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-md)] px-3 py-1.5 text-sm font-medium transition-colors select-none',
        selected() ? 'bg-surface text-text shadow-2xs' : 'text-text-muted hover:text-text',
        props.disabled === true ? 'opacity-50 cursor-not-allowed' : undefined,
        props.class,
      )}
    >
      {props.children}
    </button>
  )
}

export interface TabContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  value: string
  keepMounted?: boolean
}

export function TabContent(props: TabContentProps): JSX.Element {
  const ctx = useContext(TabsContext)
  const rest = omit(props, 'value', 'keepMounted', 'class', 'children')
  const selected = () => ctx.activeValue() === props.value

  return (
    <Show
      when={props.keepMounted !== true}
      fallback={
        <div
          {...rest}
          id={`${ctx.baseId}-panel-${props.value}`}
          role="tabpanel"
          aria-labelledby={`${ctx.baseId}-tab-${props.value}`}
          hidden={!selected()}
          class={cn('mt-3 focus-visible:outline-none', props.class)}
        >
          {props.children}
        </div>
      }
    >
      <Show when={selected()}>
        <div
          {...rest}
          id={`${ctx.baseId}-panel-${props.value}`}
          role="tabpanel"
          aria-labelledby={`${ctx.baseId}-tab-${props.value}`}
          tabindex={0}
          class={cn('mt-3 focus-visible:outline-none', props.class)}
        >
          {props.children}
        </div>
      </Show>
    </Show>
  )
}
