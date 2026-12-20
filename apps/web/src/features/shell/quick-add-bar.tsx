import type { JSX } from '@solidjs/web'
import { Plus, Upload, X } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { ApiError, bookmarksApi, invalidateQueries } from '@/api'
import { Button, FileDropzone, IconButton, TabContent, TabList, Tabs, TabTrigger, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'

function isHttpUrl(input: string): boolean {
  if (!/^https?:\/\//i.test(input)) {
    return false
  }
  return URL.canParse(input)
}

export interface QuickAddBarProps {
  inputRef?: (el: HTMLInputElement) => void
}

export function QuickAddBar(props: QuickAddBarProps): JSX.Element {
  const { t } = useTranslation()
  const [value, setValue] = createSignal('')
  const [saving, setSaving] = createSignal(false)
  const [uploadMode, setUploadMode] = createSignal(false)
  const [uploadProgress, setUploadProgress] = createSignal<number | null>(null)

  async function refreshBookmarkQueries(): Promise<void> {
    invalidateQueries(['bookmarks'])
    invalidateQueries(['users', 'me', 'bookmark-counts'])
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const raw = value().trim()
    if (raw.length === 0 || saving()) {
      return
    }
    setSaving(true)
    try {
      if (isHttpUrl(raw)) {
        const created = await bookmarksApi.create({
          type: 'link',
          url: raw,
          source: 'web',
        })
        toast.success(created.alreadyExists === true ? t('toasts.bookmark_already_exists') : t('shell.quick_add_saved'))
      } else {
        await bookmarksApi.create({
          type: 'text',
          text: raw,
          source: 'web',
        })
        toast.success(t('shell.quick_add_saved'))
      }
      setValue('')
      await refreshBookmarkQueries()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    } finally {
      setSaving(false)
    }
  }

  async function handleFiles(files: File[]): Promise<void> {
    setSaving(true)
    setUploadProgress(0)
    try {
      for (const file of files) {
        await bookmarksApi.upload({
          file,
          source: 'web',
          onProgress: percent => setUploadProgress(percent),
        })
      }
      toast.success(t('shell.quick_add_saved'))
      setUploadMode(false)
      await refreshBookmarkQueries()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('common.something_went_wrong'))
    } finally {
      setSaving(false)
      setUploadProgress(null)
    }
  }

  return (
    <div class="space-y-2">
      <div class="flex items-center gap-2">
        <form onSubmit={event => void handleSubmit(event)} class="flex min-w-0 flex-1 items-center gap-2">
          <input
            ref={el => {
              props.inputRef?.(el)
            }}
            type="text"
            value={value()}
            disabled={saving()}
            placeholder={t('shell.quick_add_placeholder')}
            aria-label={t('shell.quick_add_placeholder')}
            onInput={event => setValue(event.currentTarget.value)}
            class="h-9 min-w-0 flex-1 rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus:border-accent focus:outline-none"
          />
          <Button type="submit" size="sm" loading={saving()} disabled={value().trim().length === 0}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            <span class="hidden sm:inline">{t('shell.quick_add_save')}</span>
          </Button>
        </form>
        <IconButton
          label={t('shell.quick_add_file_tab')}
          variant={uploadMode() ? 'secondary' : 'outline'}
          size="md"
          onClick={() => setUploadMode(prev => !prev)}
        >
          <Show when={!uploadMode()} fallback={<X class="h-4 w-4" aria-hidden="true" />}>
            <Upload class="h-4 w-4" aria-hidden="true" />
          </Show>
        </IconButton>
      </div>

      <Show when={uploadMode()}>
        <Tabs defaultValue="file" class="rounded-[var(--radius-lg)] border border-border bg-surface p-3">
          <TabList class="hidden">
            <TabTrigger value="file">{t('shell.quick_add_file_tab')}</TabTrigger>
          </TabList>
          <TabContent value="file" class="mt-0">
            <FileDropzone
              multiple
              loading={saving()}
              label={t('shell.quick_add_upload_hint')}
              description={uploadProgress() !== null ? `${uploadProgress()}%` : undefined}
              onFiles={handleFiles}
              onError={msg => toast.error(msg)}
            />
          </TabContent>
        </Tabs>
      </Show>
    </div>
  )
}
