import type { JSX } from '@solidjs/web'
import { FileUp, Plus } from '@lucide/solid'
import { createSignal } from 'solid-js'
import { bookmarksApi } from '@/api'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'
import { uploadBookmarkFiles } from '../shared/upload'

function parseMultipleHttpUrls(raw: string): string[] | null {
  const lines = raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0)
  if (lines.length <= 1) {
    return null
  }
  const allUrls = lines.every(line => /^https?:\/\//i.test(line) && URL.canParse(line))
  return allUrls ? lines : null
}

function isSingleHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  return /^https?:\/\//i.test(trimmed) && URL.canParse(trimmed)
}

export function EditorCard(props: { class?: string }): JSX.Element {
  const { t } = useTranslation()
  const [content, setContent] = createSignal('')
  const [saving, setSaving] = createSignal(false)
  const [dragging, setDragging] = createSignal(false)
  const [pendingMultiUrls, setPendingMultiUrls] = createSignal<string[] | null>(null)
  let fileInputRef: HTMLInputElement | undefined

  async function saveSingleItem(): Promise<void> {
    const raw = content().trim()
    if (raw.length === 0 || saving()) {
      return
    }
    const multi = parseMultipleHttpUrls(raw)
    if (multi !== null) {
      setPendingMultiUrls(multi)
      return
    }
    setSaving(true)
    try {
      if (isSingleHttpUrl(raw)) {
        const res = await bookmarksApi.create({ type: 'link', url: raw, source: 'web' })
        toast.success(res.alreadyExists === true ? t('toasts.bookmark_already_exists') : t('shell.quick_add_saved'))
      } else {
        await bookmarksApi.create({ type: 'text', text: raw, source: 'web' })
        toast.success(t('shell.quick_add_saved'))
      }
      setContent('')
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function saveMultipleAsLinks(): Promise<void> {
    const urls = pendingMultiUrls()
    if (!urls) {
      return
    }
    setPendingMultiUrls(null)
    setSaving(true)
    try {
      for (const url of urls) {
        await bookmarksApi.create({ type: 'link', url, source: 'web' })
      }
      toast.success(t('shell.quick_add_saved'))
      setContent('')
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function saveMultipleAsText(): Promise<void> {
    const raw = content().trim()
    setPendingMultiUrls(null)
    if (raw.length === 0) {
      return
    }
    setSaving(true)
    try {
      await bookmarksApi.create({ type: 'text', text: raw, source: 'web' })
      toast.success(t('shell.quick_add_saved'))
      setContent('')
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function handleFiles(files: File[]): Promise<void> {
    if (saving()) {
      return
    }
    setSaving(true)
    await uploadBookmarkFiles(files, {
      savedMessage: t('shell.quick_add_saved'),
      errorFallback: t('common.something_went_wrong'),
    })
    setSaving(false)
  }

  function handleKeyDown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void saveSingleItem()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey) {
      return
    }
    const textarea = event.currentTarget
    const pos = textarea.selectionStart
    const value = textarea.value
    const lineStart = value.lastIndexOf('\n', pos - 1) + 1
    const currentLine = value.slice(lineStart, pos)
    const todoMatch = /^\s*-\s\[[ x]\]\s(.*)$/i.exec(currentLine)
    if (!todoMatch) {
      return
    }
    event.preventDefault()
    const bodyText = todoMatch[1] ?? ''
    if (bodyText.trim().length === 0) {
      const nextValue = `${value.slice(0, lineStart)}${value.slice(pos)}`
      setContent(nextValue)
      queueMicrotask(() => {
        textarea.setSelectionRange(lineStart, lineStart)
      })
      return
    }
    const insertion = '\n- [ ] '
    const nextValue = `${value.slice(0, pos)}${insertion}${value.slice(pos)}`
    setContent(nextValue)
    queueMicrotask(() => {
      const nextPos = pos + insertion.length
      textarea.setSelectionRange(nextPos, nextPos)
    })
  }

  return (
    <>
      <div
        onDragOver={event => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={event => {
          const related = event.relatedTarget
          if (!(related instanceof Node) || !event.currentTarget.contains(related)) {
            setDragging(false)
          }
        }}
        onDrop={event => {
          event.preventDefault()
          setDragging(false)
          const files = Array.from(event.dataTransfer?.files ?? [])
          if (files.length > 0) {
            void handleFiles(files)
          }
        }}
        class={cn(
          'flex flex-col justify-between gap-3 rounded-[var(--radius-xl)] border bg-surface p-3.5 shadow-2xs transition-colors',
          dragging() ? 'border-accent bg-accent-soft/40' : 'border-dashed border-border-strong',
          props.class,
        )}
      >
        <input
          ref={el => {
            fileInputRef = el
          }}
          type="file"
          multiple
          class="sr-only"
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
            if (files.length > 0) {
              void handleFiles(files)
            }
          }}
        />
        <textarea
          rows={4}
          value={content()}
          disabled={saving()}
          placeholder={t('editor.placeholder_v2')}
          aria-label={t('editor.new_item')}
          onInput={event => setContent(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
          onPaste={event => {
            const files = Array.from(event.clipboardData?.files ?? [])
            if (files.length > 0) {
              event.preventDefault()
              void handleFiles(files)
            }
          }}
          class="w-full resize-none bg-transparent text-sm text-text placeholder:text-text-subtle focus:outline-none"
        />

        <div class="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
          <Button size="xs" variant="ghost" disabled={saving()} onClick={() => fileInputRef?.click()}>
            <FileUp class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('preview.upload_file')}</span>
          </Button>
          <Button
            size="xs"
            variant="primary"
            loading={saving()}
            disabled={content().trim().length === 0}
            onClick={() => void saveSingleItem()}
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.add')}</span>
          </Button>
        </div>
      </div>

      <Dialog
        open={pendingMultiUrls() !== null}
        onOpenChange={open => {
          if (!open) {
            setPendingMultiUrls(null)
          }
        }}
      >
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('editor.multiple_urls_dialog_title')}</DialogTitle>
            <DialogDescription>{t('editor.multiple_urls_dialog_desc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => void saveMultipleAsText()}>
              {t('editor.import_as_text')}
            </Button>
            <Button variant="primary" onClick={() => void saveMultipleAsLinks()}>
              {t('editor.import_as_separate_bookmarks')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
