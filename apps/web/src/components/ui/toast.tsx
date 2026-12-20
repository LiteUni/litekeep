import type { JSX } from '@solidjs/web'
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from '@lucide/solid'
import { createEffect, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { hideNativePopover, showNativePopover } from './floating'

type ToastVariant = 'info' | 'success' | 'warning' | 'error'

interface ToastAction {
  label: string
  onClick: () => void | Promise<unknown>
}

export interface ToastOptions {
  id?: string
  title: string
  description?: string
  variant?: ToastVariant
  durationMs?: number
  action?: ToastAction
}

interface ToastItem extends ToastOptions {
  id: string
  variant: ToastVariant
}

const [toasts, setToasts] = createSignal<ToastItem[]>([])
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let nextToastSeq = 0

function scheduleAutoDismiss(item: ToastItem): void {
  const duration = item.durationMs ?? (item.variant === 'error' ? 7000 : 4500)
  if (duration <= 0) {
    return
  }
  const existing = timers.get(item.id)
  if (existing !== undefined) {
    clearTimeout(existing)
  }
  const timer = setTimeout(() => {
    dismissToast(item.id)
  }, duration)
  timers.set(item.id, timer)
}

function dismissToast(id?: string): void {
  if (id === undefined) {
    for (const timer of timers.values()) {
      clearTimeout(timer)
    }
    timers.clear()
    setToasts([])
    return
  }
  const timer = timers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(id)
  }
  setToasts(prev => prev.filter(item => item.id !== id))
}

export function pushToast(options: ToastOptions): string {
  const id = options.id ?? `toast-${++nextToastSeq}`
  const item: ToastItem = {
    ...options,
    id,
    variant: options.variant ?? 'info',
  }
  setToasts(prev => [...prev.filter(existing => existing.id !== id).slice(-4), item])
  scheduleAutoDismiss(item)
  return id
}

export const toast = {
  show: pushToast,
  info: (title: string, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
    pushToast({ ...options, title, variant: 'info' }),
  success: (title: string, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
    pushToast({ ...options, title, variant: 'success' }),
  warning: (title: string, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
    pushToast({ ...options, title, variant: 'warning' }),
  error: (title: string, options?: Omit<ToastOptions, 'title' | 'variant'>) =>
    pushToast({ ...options, title, variant: 'error' }),
  dismiss: dismissToast,
}

function ToastIcon(props: { variant: ToastVariant }): JSX.Element {
  return (
    <Switch fallback={<Info class="h-4 w-4 shrink-0 text-accent mt-0.5" aria-hidden="true" />}>
      <Match when={props.variant === 'success'}>
        <CheckCircle2 class="h-4 w-4 shrink-0 text-success mt-0.5" aria-hidden="true" />
      </Match>
      <Match when={props.variant === 'warning'}>
        <TriangleAlert class="h-4 w-4 shrink-0 text-warning mt-0.5" aria-hidden="true" />
      </Match>
      <Match when={props.variant === 'error'}>
        <AlertCircle class="h-4 w-4 shrink-0 text-danger mt-0.5" aria-hidden="true" />
      </Match>
    </Switch>
  )
}

export function Toaster(): JSX.Element {
  const { t } = useTranslation()
  let regionRef: HTMLDivElement | undefined

  createEffect(
    () => toasts().length > 0,
    hasToasts => {
      if (!regionRef) {
        return
      }
      if (hasToasts) {
        showNativePopover(regionRef)
      } else {
        hideNativePopover(regionRef)
      }
    },
  )

  onSettled(() => {
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer)
      }
      timers.clear()
    }
  })

  function pauseTimer(id: string): void {
    const timer = timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }

  return (
    <div
      ref={el => {
        regionRef = el
      }}
      popover="manual"
      role="region"
      aria-label="Notifications"
      class="lk-toast-region"
    >
      <div class="flex flex-col gap-2">
        <For each={toasts()}>
          {item => (
            <div
              role={item.variant === 'error' ? 'alert' : 'status'}
              aria-live={item.variant === 'error' ? 'assertive' : 'polite'}
              onPointerEnter={() => pauseTimer(item.id)}
              onPointerLeave={() => scheduleAutoDismiss(item)}
              onFocusIn={() => pauseTimer(item.id)}
              onFocusOut={() => scheduleAutoDismiss(item)}
              class={cn(
                'pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-lg)] border bg-surface-elevated p-3.5 text-sm text-text shadow-md',
                item.variant === 'error' ? 'border-danger/40' : 'border-border',
              )}
            >
              <ToastIcon variant={item.variant} />
              <div class="min-w-0 flex-1 space-y-1">
                <p class="font-medium leading-snug text-text">{item.title}</p>
                <Show when={item.description}>
                  {desc => <p class="text-xs leading-relaxed text-text-muted">{desc()}</p>}
                </Show>
                <Show when={item.action}>
                  {action => (
                    <button
                      type="button"
                      class="mt-1 inline-flex text-xs font-semibold text-accent hover:underline"
                      onClick={() => {
                        void action().onClick()
                        dismissToast(item.id)
                      }}
                    >
                      {action().label}
                    </button>
                  )}
                </Show>
              </div>
              <button
                type="button"
                aria-label={t('actions.dismiss')}
                class="rounded-[var(--radius-sm)] p-1 text-text-subtle hover:bg-surface-hover hover:text-text"
                onClick={() => dismissToast(item.id)}
              >
                <X class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </For>
      </div>
    </div>
  )
}
