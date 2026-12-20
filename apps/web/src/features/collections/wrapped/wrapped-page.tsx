import type { ZWrappedStats } from '@/api'
import type { JSX } from '@solidjs/web'
import { WRAPPED_MIN_BOOKMARKS, WRAPPED_YEAR } from '@liteuni/litekeep-shared/wrapped'
import { ChevronLeft, ChevronRight, Download, Share2, Sparkles } from '@lucide/solid'
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { createQuery, usersApi } from '@/api'
import { Alert, Badge, Button, EmptyState, IconButton, PageHeader, Skeleton, toast } from '@/components/ui'
import { getErrorMessage, showApiErrorToast } from '@/features/bookmarks'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { A } from '@/router'

function formatHourLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24
  return `${String(normalized).padStart(2, '0')}:00`
}

function getWeekdayName(dayIndex: number): string {
  const refDate = new Date(Date.UTC(2026, 2, 1 + dayIndex))
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' }).format(refDate)
}

async function renderPosterPng(
  stats: ZWrappedStats,
  year: number,
  labels: {
    title: string
    saves: string
    days: string
    streak: string
    peakHour: string
    topSite: string
    topTag: string
    footer: string
  },
): Promise<Blob | null> {
  return new Promise(resolve => {
    const canvas = document.createElement('canvas')
    canvas.width = 960
    canvas.height = 1200
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      resolve(null)
      return
    }
    ctx.fillStyle = '#f8f5ef'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    ctx.fillStyle = '#1f2937'
    ctx.font = 'bold 48px system-ui, sans-serif'
    ctx.fillText(labels.title, 72, 120)

    ctx.fillStyle = '#4f46e5'
    ctx.font = 'bold 128px system-ui, sans-serif'
    ctx.fillText(String(stats.totalBookmarks), 72, 285)

    ctx.fillStyle = '#4b5563'
    ctx.font = '600 28px system-ui, sans-serif'
    ctx.fillText(labels.saves.toUpperCase(), 72, 330)

    const rows: [string, string][] = [
      [labels.days, String(stats.activeDays)],
      [labels.streak, `${stats.longestStreak}d`],
      [labels.peakHour, formatHourLabel(stats.peakHour)],
      [labels.topSite, stats.topDomains[0]?.domain ?? '-'],
      [labels.topTag, stats.topTags.length > 0 ? `#${stats.topTags[0].name}` : '-'],
    ]

    let y = 440
    for (const [k, v] of rows) {
      ctx.fillStyle = '#e5e0d5'
      ctx.fillRect(72, y - 42, 816, 1)
      ctx.fillStyle = '#6b7280'
      ctx.font = '500 26px system-ui, sans-serif'
      ctx.fillText(k, 72, y + 18)
      ctx.fillStyle = '#111827'
      ctx.font = 'bold 30px system-ui, sans-serif'
      ctx.fillText(v, 440, y + 18)
      y += 110
    }

    ctx.fillStyle = '#6b7280'
    ctx.font = '500 22px system-ui, sans-serif'
    ctx.fillText(`${labels.footer} · ${year}`, 72, 1120)

    canvas.toBlob(blob => resolve(blob), 'image/png')
  })
}

export function WrappedPage(): JSX.Element {
  const { t } = useTranslation()
  const [slideIndex, setSlideIndex] = createSignal(0)
  const totalSlides = 7

  const wrappedQuery = createQuery({
    key: ['users', 'me', 'wrapped'] as const,
    fetcher: async () => usersApi.wrapped(),
  })

  onSettled(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'ArrowRight') {
        setSlideIndex(prev => Math.min(totalSlides - 1, prev + 1))
      } else if (event.key === 'ArrowLeft') {
        setSlideIndex(prev => Math.max(0, prev - 1))
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  })

  const stats = () => wrappedQuery.data()
  const year = () => stats()?.year ?? WRAPPED_YEAR

  const maxHourCount = createMemo(() => {
    const hourly = stats()?.hourlyActivity ?? []
    return Math.max(1, ...hourly)
  })

  async function handleShare(): Promise<void> {
    const s = stats()
    if (!s) {
      return
    }
    const shareText = `${t('wrapped.share_text', { year: year() })}: ${s.totalBookmarks} saves, ${s.longestStreak} day streak`
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('wrapped.title', { year: year() }), text: shareText })
        return
      } catch {
        // Fall through to clipboard copy when share dialog is dismissed or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(shareText)
      toast.success(t('actions.copied'))
    } catch {
      toast.error(t('common.something_went_wrong'))
    }
  }

  async function handleDownload(): Promise<void> {
    const s = stats()
    if (!s) {
      return
    }
    try {
      const blob = await renderPosterPng(s, year(), {
        title: t('wrapped.title', { year: year() }),
        saves: t('wrapped.summary.saves'),
        days: t('wrapped.summary.active_days'),
        streak: t('wrapped.summary.streak'),
        peakHour: t('wrapped.summary.peak_hour'),
        topSite: t('wrapped.summary.top_site'),
        topTag: t('wrapped.summary.top_tag'),
        footer: t('wrapped.footer'),
      })
      if (!blob) {
        return
      }
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = `litekeep-wrapped-${year()}.png`
      link.click()
      URL.revokeObjectURL(objectUrl)
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  return (
    <div class="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title={t('wrapped.title', { year: year() })}
        icon={<Sparkles class="h-4 w-4 text-accent" aria-hidden="true" />}
        actions={
          <Show when={stats() !== undefined}>
            <div class="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void handleShare()}>
                <Share2 class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('wrapped.share')}</span>
              </Button>
              <Button size="sm" variant="primary" onClick={() => void handleDownload()}>
                <Download class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('wrapped.download')}</span>
              </Button>
            </div>
          </Show>
        }
      />

      <Show when={!wrappedQuery.isLoading()} fallback={<Skeleton class="h-96 w-full rounded-[var(--radius-xl)]" />}>
        <Show
          when={getErrorMessage(wrappedQuery.error()) === null}
          fallback={
            <Alert variant="danger" title={t('wrapped.failed_to_load', { year: year() })}>
              <Button size="xs" variant="outline" onClick={() => void wrappedQuery.refetch()}>
                {t('wrapped.retry')}
              </Button>
            </Alert>
          }
        >
          <Show
            when={stats() && stats()!.totalBookmarks >= WRAPPED_MIN_BOOKMARKS}
            fallback={
              <EmptyState
                icon={<Sparkles class="h-5 w-5" aria-hidden="true" />}
                title={t('wrapped.title', { year: year() })}
                description={t('settings.stats.empty_description')}
                action={
                  <A href="/dashboard/bookmarks">
                    <Button variant="primary">{t('actions.go_home')}</Button>
                  </A>
                }
              />
            }
          >
            <div class="space-y-4">
              <div class="relative overflow-hidden rounded-[var(--radius-xl)] border border-border bg-gradient-to-br from-surface via-surface to-accent-soft/40 p-6 shadow-md sm:p-10 min-h-88 flex flex-col justify-between">
                <Show when={slideIndex() === 0}>
                  <div class="space-y-4">
                    <Badge variant="accent">{year()}</Badge>
                    <h2 class="text-3xl font-bold tracking-tight text-text sm:text-4xl">{t('wrapped.cover.title')}</h2>
                    <p class="text-sm text-text-muted">{t('wrapped.cover.hint')}</p>
                  </div>
                </Show>

                <Show when={slideIndex() === 1 && stats()}>
                  {s => (
                    <div class="space-y-5">
                      <p class="text-sm text-text-muted">{t('wrapped.total.before', { year: year() })}</p>
                      <p class="text-6xl font-black tracking-tight tabular-nums text-accent">{s().totalBookmarks}</p>
                      <p class="text-lg font-medium text-text">
                        {t('wrapped.total.after', { count: s().totalBookmarks })}
                      </p>
                      <div class="grid grid-cols-3 gap-3 pt-2">
                        <div class="rounded-[var(--radius-lg)] border border-border bg-surface/80 p-3">
                          <p class="text-xs text-text-muted">{t('wrapped.total.links')}</p>
                          <p class="text-xl font-bold tabular-nums">{s().bookmarksByType.link}</p>
                        </div>
                        <div class="rounded-[var(--radius-lg)] border border-border bg-surface/80 p-3">
                          <p class="text-xs text-text-muted">{t('wrapped.total.notes')}</p>
                          <p class="text-xl font-bold tabular-nums">{s().bookmarksByType.text}</p>
                        </div>
                        <div class="rounded-[var(--radius-lg)] border border-border bg-surface/80 p-3">
                          <p class="text-xs text-text-muted">{t('wrapped.total.files')}</p>
                          <p class="text-xl font-bold tabular-nums">{s().bookmarksByType.asset}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </Show>

                <Show when={slideIndex() === 2 && stats()}>
                  {s => (
                    <div class="space-y-4">
                      <p class="text-4xl font-black tabular-nums text-text">
                        {s().activeDays}{' '}
                        <span class="text-lg font-medium text-text-muted">
                          {t('wrapped.calendar.after', { count: s().activeDays })}
                        </span>
                      </p>
                      <p class="text-sm font-medium text-accent">
                        {t('wrapped.calendar.streak', { count: s().longestStreak })}
                      </p>
                      <Show when={s().mostActiveDay}>
                        {busiest => (
                          <p class="text-sm text-text-muted">
                            {t('wrapped.calendar.busiest', {
                              date: busiest().date,
                              count: busiest().count,
                            })}
                          </p>
                        )}
                      </Show>
                      <div class="grid grid-cols-12 gap-1 pt-2">
                        <For each={s().monthlyActivity}>
                          {monthItem => (
                            <div class="flex flex-col items-center gap-1">
                              <div class="flex h-16 w-full items-end rounded-[var(--radius-sm)] bg-surface-muted p-0.5">
                                <div
                                  class="w-full rounded-[2px] bg-accent transition-all"
                                  style={{
                                    height: `${Math.min(
                                      100,
                                      Math.max(
                                        8,
                                        (monthItem.count / Math.max(1, ...s().monthlyActivity.map(m => m.count))) * 100,
                                      ),
                                    )}%`,
                                  }}
                                />
                              </div>
                              <span class="text-[10px] tabular-nums text-text-subtle">{monthItem.month}</span>
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Show>

                <Show when={slideIndex() === 3 && stats()}>
                  {s => (
                    <div class="space-y-4">
                      <p class="text-2xl font-bold text-text">
                        {formatHourLabel(s().peakHour)}{' '}
                        <span class="text-base font-normal text-text-muted">{t('wrapped.rhythm.after')}</span>
                      </p>
                      <p class="text-sm text-text-muted">
                        {t('wrapped.rhythm.weekday', { day: getWeekdayName(s().peakDayOfWeek) })}
                      </p>
                      <div aria-label={t('wrapped.rhythm.chart')} class="flex h-28 items-end gap-1 pt-2">
                        <For each={s().hourlyActivity}>
                          {(count, hourIdx) => (
                            <div
                              title={`${formatHourLabel(hourIdx())}: ${count}`}
                              class="flex-1 rounded-t-[2px] bg-accent/80 transition-all"
                              style={{
                                height: `${Math.max(6, Math.round((count / maxHourCount()) * 100))}%`,
                              }}
                            />
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Show>

                <Show when={slideIndex() === 4 && stats()}>
                  {s => (
                    <div class="space-y-4">
                      <h2 class="text-xl font-bold text-text">{t('wrapped.sites.title')}</h2>
                      <div class="space-y-2.5">
                        <For each={s().topDomains}>
                          {domainItem => (
                            <div class="flex items-center justify-between rounded-[var(--radius-md)] border border-border bg-surface/80 px-3 py-2 text-sm">
                              <span class="font-medium text-text">{domainItem.domain}</span>
                              <Badge variant="secondary">{t('wrapped.sites.count', { count: domainItem.count })}</Badge>
                            </div>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Show>

                <Show when={slideIndex() === 5 && stats()}>
                  {s => (
                    <div class="space-y-5">
                      <div class="space-y-2">
                        <h2 class="text-xl font-bold text-text">{t('wrapped.tags.title')}</h2>
                        <div class="flex flex-wrap gap-2">
                          <For each={s().topTags}>
                            {tag => (
                              <Badge variant="accent" class="px-3 py-1 text-sm">
                                #{tag.name} ({tag.count})
                              </Badge>
                            )}
                          </For>
                        </div>
                      </div>

                      <Show when={s().firstBookmark}>
                        {first => {
                          const firstTitle = () => first().title
                          return (
                            <p class="text-sm text-text-muted">
                              {firstTitle() !== null && firstTitle()!.length > 0
                                ? `${t('wrapped.extras.first_save', {
                                    date: formatShortDate(first().createdAt),
                                  })} “${firstTitle()}”`
                                : t('wrapped.extras.first_save_untitled', {
                                    date: formatShortDate(first().createdAt),
                                  })}
                            </p>
                          )
                        }}
                      </Show>

                      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div class="rounded-[var(--radius-md)] border border-border bg-surface/80 p-2.5">
                          <p class="text-xs text-text-muted">{t('wrapped.extras.favourites')}</p>
                          <p class="text-lg font-bold tabular-nums">{s().totalFavorites}</p>
                        </div>
                        <div class="rounded-[var(--radius-md)] border border-border bg-surface/80 p-2.5">
                          <p class="text-xs text-text-muted">{t('wrapped.extras.highlights')}</p>
                          <p class="text-lg font-bold tabular-nums">{s().totalHighlights}</p>
                        </div>
                        <div class="rounded-[var(--radius-md)] border border-border bg-surface/80 p-2.5">
                          <p class="text-xs text-text-muted">{t('wrapped.extras.tags_created')}</p>
                          <p class="text-lg font-bold tabular-nums">{s().totalTags}</p>
                        </div>
                        <div class="rounded-[var(--radius-md)] border border-border bg-surface/80 p-2.5">
                          <p class="text-xs text-text-muted">{t('wrapped.extras.lists_created')}</p>
                          <p class="text-lg font-bold tabular-nums">{s().totalLists}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </Show>

                <Show when={slideIndex() === 6 && stats()}>
                  {s => (
                    <div class="grid gap-3 sm:grid-cols-3">
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.saves')}</p>
                        <p class="text-2xl font-bold tabular-nums">{s().totalBookmarks}</p>
                      </div>
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.active_days')}</p>
                        <p class="text-2xl font-bold tabular-nums">{s().activeDays}</p>
                      </div>
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.streak')}</p>
                        <p class="text-2xl font-bold tabular-nums">
                          {t('wrapped.summary.streak_value', { count: s().longestStreak })}
                        </p>
                      </div>
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.peak_hour')}</p>
                        <p class="text-lg font-semibold tabular-nums">{formatHourLabel(s().peakHour)}</p>
                      </div>
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.top_site')}</p>
                        <p class="truncate text-lg font-semibold">{s().topDomains[0]?.domain ?? '-'}</p>
                      </div>
                      <div class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
                        <p class="text-xs text-text-muted">{t('wrapped.summary.top_tag')}</p>
                        <p class="truncate text-lg font-semibold">
                          {s().topTags.length > 0 ? `#${s().topTags[0].name}` : '-'}
                        </p>
                      </div>
                    </div>
                  )}
                </Show>

                <div class="mt-6 flex items-center justify-between pt-4 border-t border-border/50">
                  <IconButton
                    size="sm"
                    variant="outline"
                    label={t('wrapped.previous')}
                    disabled={slideIndex() === 0}
                    onClick={() => setSlideIndex(prev => Math.max(0, prev - 1))}
                  >
                    <ChevronLeft class="h-4 w-4" aria-hidden="true" />
                  </IconButton>

                  <div class="flex items-center gap-1.5">
                    <For each={Array.from({ length: totalSlides }, (_, idx) => idx)}>
                      {idx => (
                        <button
                          type="button"
                          aria-label={t('wrapped.go_to_card', {
                            number: idx + 1,
                            total: totalSlides,
                          })}
                          onClick={() => setSlideIndex(idx)}
                          class={cn(
                            'h-2 rounded-full transition-all',
                            slideIndex() === idx ? 'w-6 bg-accent' : 'w-2 bg-border-strong',
                          )}
                        />
                      )}
                    </For>
                  </div>

                  <IconButton
                    size="sm"
                    variant="outline"
                    label={t('wrapped.next')}
                    disabled={slideIndex() >= totalSlides - 1}
                    onClick={() => setSlideIndex(prev => Math.min(totalSlides - 1, prev + 1))}
                  >
                    <ChevronRight class="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  )
}
