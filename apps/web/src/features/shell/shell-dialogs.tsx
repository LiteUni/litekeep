import type { ZProblemReportCategory } from '@liteuni/litekeep-shared/schemas/problem-reports'
import type { JSX } from '@solidjs/web'
import { PROBLEM_REPORT_CATEGORIES } from '@liteuni/litekeep-shared/constants'
import { createMemo, createSignal, For } from 'solid-js'
import { ApiError, problemReportsApi } from '@/api'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
  Select,
  Textarea,
  toast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { collectClientDiagnostics, useTheme } from '@/session'

interface ShortcutRow {
  label: string
  keys: string[]
}

export function ShortcutsDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  const { t } = useTranslation()

  const rows = createMemo<ShortcutRow[]>(() => [
    { label: t('shell.command_palette_trigger'), keys: ['mod', 'K'] },
    { label: t('shell.search'), keys: ['/'] },
    { label: t('shell.keyboard_shortcuts'), keys: ['?'] },
    { label: t('actions.close'), keys: ['Esc'] },
  ])

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('shell.keyboard_shortcuts')}</DialogTitle>
        </DialogHeader>
        <div class="mt-4 divide-y divide-border rounded-[var(--radius-lg)] border border-border">
          <For each={rows()}>
            {row => (
              <div class="flex items-center justify-between px-3.5 py-2.5 text-sm">
                <span class="text-text">{row.label}</span>
                <Kbd keys={row.keys} />
              </div>
            )}
          </For>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ProblemReportDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  const { t } = useTranslation()
  const { resolved } = useTheme()
  const [category, setCategory] = createSignal<ZProblemReportCategory>('bug')
  const [description, setDescription] = createSignal('')
  const [submitting, setSubmitting] = createSignal(false)
  const [errorText, setErrorText] = createSignal<string | undefined>(undefined)

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const trimmed = description().trim()
    if (trimmed.length < 10) {
      setErrorText(t('form_errors.string_min', { count: 10 }))
      return
    }
    setErrorText(undefined)
    setSubmitting(true)
    try {
      await problemReportsApi.submit({
        category: category(),
        description: trimmed,
        diagnostics: collectClientDiagnostics(resolved()),
      })
      toast.success(t('actions.confirm'))
      setDescription('')
      props.onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('shell.report_problem')}</DialogTitle>
          <DialogDescription>{t('problem_report.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={event => void handleSubmit(event)} class="mt-4 space-y-4">
          <Select
            label={t('common.type')}
            value={category()}
            onChange={event => setCategory(event.currentTarget.value as ZProblemReportCategory)}
            options={PROBLEM_REPORT_CATEGORIES.map(item => ({
              value: item,
              label: item.replace('_', ' '),
            }))}
          />
          <Textarea
            label={t('common.description')}
            value={description()}
            error={errorText()}
            rows={4}
            onInput={event => setDescription(event.currentTarget.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={submitting()}>
              {t('actions.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
