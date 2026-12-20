import type { JSX } from '@solidjs/web'
import {
  findScrollableParent,
  getReadingPosition,
  SCROLL_THROTTLE_MS,
  scrollToReadingPosition,
} from '@liteuni/litekeep-shared/utils/reading-progress-dom'
import { BookmarkCheck, X } from '@lucide/solid'
import { createEffect, createSignal, onSettled, Show } from 'solid-js'
import { bookmarksApi, createQuery } from '@/api'
import { Button, IconButton } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'

const minResumePercent = 3
const saveDebounceMs = 1000

export interface ScrollProgressTrackerProps {
  bookmarkId: string
  contentElement: () => HTMLElement | undefined
}

export function ScrollProgressTracker(props: ScrollProgressTrackerProps): JSX.Element {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = createSignal(false)

  const progressQuery = createQuery({
    key: () => ['bookmarks', props.bookmarkId, 'reading-progress'] as const,
    fetcher: async () => bookmarksApi.getReadingProgress(props.bookmarkId),
  })

  const showResumeBanner = () => {
    if (dismissed()) {
      return false
    }
    const progress = progressQuery.data()
    if (!progress) {
      return false
    }
    return (progress.readingProgressPercent ?? 0) >= minResumePercent && progress.readingProgressOffset > 0
  }

  function handleContinueReading(): void {
    const el = props.contentElement()
    const saved = progressQuery.data()
    if (el && saved) {
      scrollToReadingPosition(el, saved.readingProgressOffset, 'smooth', saved.readingProgressAnchor)
    }
    setDismissed(true)
  }

  let throttleTimer: ReturnType<typeof setTimeout> | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  function clearTimers(): void {
    if (throttleTimer !== undefined) {
      clearTimeout(throttleTimer)
      throttleTimer = undefined
    }
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
  }

  createEffect(
    () => props.contentElement(),
    container => {
      clearTimers()
      if (!container) {
        return undefined
      }
      const scrollTarget = findScrollableParent(container)
      const listenerTarget = scrollTarget === document.documentElement ? window : scrollTarget

      function recordScroll(): void {
        if (throttleTimer !== undefined) {
          return
        }
        throttleTimer = setTimeout(() => {
          throttleTimer = undefined
          if (!container) {
            return
          }
          const position = getReadingPosition(container)
          if (!position) {
            return
          }
          if (saveTimer !== undefined) {
            clearTimeout(saveTimer)
          }
          saveTimer = setTimeout(() => {
            saveTimer = undefined
            void bookmarksApi.updateReadingProgress(props.bookmarkId, {
              readingProgressOffset: position.offset,
              readingProgressAnchor: position.anchor,
              readingProgressPercent: position.percent,
            })
          }, saveDebounceMs)
        }, SCROLL_THROTTLE_MS)
      }

      listenerTarget.addEventListener('scroll', recordScroll, { passive: true })
      return () => {
        clearTimers()
        listenerTarget.removeEventListener('scroll', recordScroll)
      }
    },
  )

  onSettled(() => clearTimers)

  return (
    <Show when={showResumeBanner()}>
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-accent/30 bg-accent-soft/60 px-3.5 py-2 text-sm text-text">
        <div class="flex items-center gap-2">
          <BookmarkCheck class="h-4 w-4 text-accent shrink-0" aria-hidden="true" />
          <span>
            {progressQuery.data()?.readingProgressPercent !== null &&
            progressQuery.data()?.readingProgressPercent !== undefined
              ? t('preview.continue_reading_percent', {
                  percent: Math.round(progressQuery.data()?.readingProgressPercent ?? 0),
                })
              : t('preview.continue_reading')}
          </span>
        </div>
        <div class="flex items-center gap-1.5">
          <Button size="xs" variant="primary" onClick={handleContinueReading}>
            {t('preview.continue_button')}
          </Button>
          <IconButton size="xs" variant="ghost" label={t('actions.dismiss')} onClick={() => setDismissed(true)}>
            <X class="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </Show>
  )
}
