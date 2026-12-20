import type { JSX } from '@solidjs/web'
import { omit } from 'solid-js'
import { cn } from '@/lib/cn'

export function Table(props: JSX.HTMLAttributes<HTMLTableElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <div class="w-full overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
      <table {...rest} class={cn('w-full caption-bottom border-collapse text-sm', props.class)}>
        {props.children}
      </table>
    </div>
  )
}

export function TableHeader(props: JSX.HTMLAttributes<HTMLTableSectionElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <thead {...rest} class={cn('border-b border-border bg-surface-muted/60', props.class)}>
      {props.children}
    </thead>
  )
}

export function TableBody(props: JSX.HTMLAttributes<HTMLTableSectionElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <tbody {...rest} class={cn('[&_tr:last-child]:border-0', props.class)}>
      {props.children}
    </tbody>
  )
}

export function TableRow(props: JSX.HTMLAttributes<HTMLTableRowElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <tr {...rest} class={cn('border-b border-border transition-colors hover:bg-surface-hover/50', props.class)}>
      {props.children}
    </tr>
  )
}

export function TableHead(props: JSX.ThHTMLAttributes<HTMLTableCellElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <th
      {...rest}
      class={cn(
        'h-10 px-3.5 text-start align-middle text-xs font-semibold uppercase tracking-wider text-text-muted',
        props.class,
      )}
    >
      {props.children}
    </th>
  )
}

export function TableCell(props: JSX.TdHTMLAttributes<HTMLTableCellElement>): JSX.Element {
  const rest = omit(props, 'class', 'children')
  return (
    <td {...rest} class={cn('px-3.5 py-2.5 align-middle text-text', props.class)}>
      {props.children}
    </td>
  )
}
