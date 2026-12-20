import type { RouteDefinition, RouteSectionProps } from '@solidjs/router'
import type { JSX } from '@solidjs/web'
import {
  browserHistory,
  createRouter,
  useLinkState,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from '@solidjs/router'
import { createEffect, omit, Show, untrack } from 'solid-js'
import { cn } from '@/lib/cn'

export { useLocation, useNavigate, useParams, useSearchParams, type RouteDefinition, type RouteSectionProps }

export interface RouterProps {
  routes?: readonly RouteDefinition[]
  initialUrl?: string
  children?: JSX.Element
}

export function Router(props: RouterProps): JSX.Element {
  const initialUrl = untrack(() => props.initialUrl)
  if (initialUrl !== undefined && typeof window !== 'undefined') {
    window.history.replaceState(null, '', initialUrl)
  }

  const configuredRoutes = untrack(() => props.routes)
  const hasRoutes = configuredRoutes !== undefined
  const routes: readonly RouteDefinition[] = configuredRoutes ?? [{ path: '/*', component: () => props.children }]
  const Instance = createRouter({
    routes,
    history: browserHistory(),
  })

  return (
    <Instance>
      {sectionProps => (
        <>
          {sectionProps.children}
          <Show when={hasRoutes}>{props.children}</Show>
        </>
      )}
    </Instance>
  )
}

export function Navigate(props: { to: string; replace?: boolean; state?: unknown }): JSX.Element {
  const navigate = useNavigate()
  createEffect(
    () => ({ to: props.to, replace: props.replace ?? true, state: props.state }),
    target => {
      untrack(() => {
        navigate(target.to, { replace: target.replace, state: target.state })
      })
    },
  )
  return null
}

interface AnchorProps extends Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'state'> {
  href: string
  activeClass?: string
  inactiveClass?: string
  end?: boolean
  replace?: boolean
  state?: unknown
}

export function A(props: AnchorProps): JSX.Element {
  const link = useLinkState(() => props.href, { end: untrack(() => props.end) })
  const rest = omit(props, 'href', 'activeClass', 'inactiveClass', 'end', 'replace', 'state', 'class', 'aria-current')

  return (
    <a
      {...rest}
      href={props.href}
      replace={props.replace}
      state={props.state !== undefined ? JSON.stringify(props.state) : undefined}
      aria-current={props['aria-current'] ?? (link.current() ? 'page' : undefined)}
      class={cn(props.class, link.active() ? props.activeClass : props.inactiveClass)}
    >
      {props.children}
    </a>
  )
}
