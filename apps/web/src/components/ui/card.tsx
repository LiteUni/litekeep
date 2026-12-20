import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '@/lib/cn'

export function Card(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div
      {...rest}
      class={cn('rounded-[var(--radius-xl)] border border-border bg-surface text-text shadow-xs', props.class)}
    >
      {props.children}
    </div>
  )
}

export function CardHeader(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('flex flex-col gap-1.5 p-5', props.class)}>
      {props.children}
    </div>
  )
}

export function CardTitle(props: JSX.HTMLAttributes<HTMLHeadingElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <h3 {...rest} class={cn('text-base font-semibold leading-snug tracking-tight text-text', props.class)}>
      {props.children}
    </h3>
  )
}

export function CardDescription(props: JSX.HTMLAttributes<HTMLParagraphElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <p {...rest} class={cn('text-sm text-text-muted', props.class)}>
      {props.children}
    </p>
  )
}

export function CardContent(props: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div {...rest} class={cn('p-5 pt-0', props.class)}>
      {props.children}
    </div>
  )
}
