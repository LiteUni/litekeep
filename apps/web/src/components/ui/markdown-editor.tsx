import type { JSX } from '@solidjs/web'
import { Bold, Code, Eye, Italic, Link2, List, PenLine } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { IconButton } from './icon-button'
import { MarkdownView } from './markdown-view'
import { TabContent, TabList, Tabs, TabTrigger } from './tabs'

export interface MarkdownEditorProps {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  minRows?: number
  disabled?: boolean
  class?: string
}

export function MarkdownEditor(props: MarkdownEditorProps): JSX.Element {
  const { t } = useTranslation()
  const [mode, setMode] = createSignal<'write' | 'preview'>('write')
  let textareaRef: HTMLTextAreaElement | undefined

  function wrapSelection(prefix: string, suffix = prefix, fallback = 'text'): void {
    if (!textareaRef || props.disabled === true) {
      return
    }
    const start = textareaRef.selectionStart
    const end = textareaRef.selectionEnd
    const selected = props.value.slice(start, end) || fallback
    const updated = `${props.value.slice(0, start)}${prefix}${selected}${suffix}${props.value.slice(end)}`
    props.onChange(updated)
    queueMicrotask(() => {
      if (!textareaRef) {
        return
      }
      textareaRef.focus()
      textareaRef.setSelectionRange(start + prefix.length, start + prefix.length + selected.length)
    })
  }

  function prefixLine(prefix: string): void {
    if (!textareaRef || props.disabled === true) {
      return
    }
    const pos = textareaRef.selectionStart
    const lineStart = props.value.lastIndexOf('\n', pos - 1) + 1
    const updated = `${props.value.slice(0, lineStart)}${prefix}${props.value.slice(lineStart)}`
    props.onChange(updated)
    queueMicrotask(() => {
      textareaRef?.focus()
    })
  }

  return (
    <Tabs
      value={mode()}
      onValueChange={next => setMode(next === 'preview' ? 'preview' : 'write')}
      class={cn('rounded-[var(--radius-lg)] border border-border bg-surface p-2', props.class)}
    >
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <TabList class="border-0 bg-surface-muted p-0.5">
          <TabTrigger value="write" class="h-7 px-2.5 text-xs">
            <PenLine class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.edit')}</span>
          </TabTrigger>
          <TabTrigger value="preview" class="h-7 px-2.5 text-xs">
            <Eye class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.preview')}</span>
          </TabTrigger>
        </TabList>

        <Show when={mode() === 'write'}>
          <div class="flex items-center gap-0.5">
            <IconButton label="Bold" size="xs" onClick={() => wrapSelection('**')}>
              <Bold class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label="Italic" size="xs" onClick={() => wrapSelection('*')}>
              <Italic class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label="Code" size="xs" onClick={() => wrapSelection('`')}>
              <Code class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label="Link" size="xs" onClick={() => wrapSelection('[', '](https://)', 'link')}>
              <Link2 class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
            <IconButton label="List" size="xs" onClick={() => prefixLine('- ')}>
              <List class="h-3.5 w-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        </Show>
      </div>

      <TabContent value="write" class="mt-2">
        <textarea
          ref={el => {
            textareaRef = el
          }}
          rows={props.minRows ?? 6}
          disabled={props.disabled}
          value={props.value}
          placeholder={props.placeholder}
          onInput={event => props.onChange(event.currentTarget.value)}
          class="w-full resize-y rounded-[var(--radius-md)] border border-transparent bg-transparent p-2 text-sm text-text placeholder:text-text-subtle focus:border-border focus:outline-none"
        />
      </TabContent>
      <TabContent value="preview" class="mt-2 min-h-36 p-2">
        <Show
          when={props.value.trim().length > 0}
          fallback={<p class="text-sm text-text-subtle">{props.placeholder ?? 'Nothing to preview'}</p>}
        >
          <MarkdownView content={props.value} class="text-sm" />
        </Show>
      </TabContent>
    </Tabs>
  )
}
