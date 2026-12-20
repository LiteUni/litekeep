import type { JSX } from '@solidjs/web'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { createEffect } from 'solid-js'
import { cn } from '@/lib/cn'

export interface MarkdownViewProps {
  content: string
  class?: string
}

marked.setOptions({
  breaks: true,
  gfm: true,
})

/** Render markdown safely by appending a DOMPurify-sanitized document fragment */
export function MarkdownView(props: MarkdownViewProps): JSX.Element {
  let containerRef: HTMLDivElement | undefined

  createEffect(
    () => props.content,
    markdown => {
      if (!containerRef) {
        return
      }
      if (markdown.length === 0) {
        containerRef.replaceChildren()
        return
      }
      const rawHtml = marked.parse(markdown, { async: false })
      const fragment = DOMPurify.sanitize(rawHtml, {
        RETURN_DOM_FRAGMENT: true,
      })
      if (!fragment) {
        containerRef.replaceChildren()
        return
      }
      for (const anchor of fragment.querySelectorAll('a[href]')) {
        anchor.setAttribute('target', '_blank')
        anchor.setAttribute('rel', 'noopener noreferrer')
      }
      containerRef.replaceChildren(fragment)
    },
  )

  return (
    <div
      ref={el => {
        containerRef = el
      }}
      class={cn('lk-prose', props.class)}
    />
  )
}
