import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import { Download, ExternalLink, ImagePlus, Paperclip, Trash2, Upload } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { assetsApi, bookmarksApi } from '@/api'
import { Button, ConfirmDialog, IconButton, toast } from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import {
  getAssetIdByType,
  getBookmarkAssetUrl,
  invalidateBookmarkQueries,
  showApiErrorToast,
} from '../shared/normalize'
import { uploadOrReplaceBanner } from '../shared/upload'

type BookmarkAssetItem = ZBookmark['assets'][number]

export function AttachmentBox(props: { bookmark: ZBookmark; onChanged?: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [uploading, setUploading] = createSignal(false)
  const [bannerUploading, setBannerUploading] = createSignal(false)
  const [deleteTarget, setDeleteTarget] = createSignal<BookmarkAssetItem | null>(null)
  let fileInputRef: HTMLInputElement | undefined
  let bannerInputRef: HTMLInputElement | undefined

  const bannerId = () => getAssetIdByType(props.bookmark, 'bannerImage')

  async function handleAttachFile(file: File): Promise<void> {
    setUploading(true)
    try {
      const uploaded = await assetsApi.upload(file)
      await bookmarksApi.attachAsset(props.bookmark.id, {
        id: uploaded.assetId,
        assetType: 'userUploaded',
      })
      toast.success(t('toasts.attachments.attached'))
      invalidateBookmarkQueries()
      props.onChanged?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setUploading(false)
    }
  }

  async function handleBannerUpload(file: File): Promise<void> {
    setBannerUploading(true)
    try {
      await uploadOrReplaceBanner(props.bookmark.id, file, bannerId())
      toast.success(t('toasts.bookmarks.update_banner'))
      props.onChanged?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    } finally {
      setBannerUploading(false)
    }
  }

  async function handleDeleteAttachment(): Promise<void> {
    const asset = deleteTarget()
    if (!asset) {
      return
    }
    try {
      await bookmarksApi.detachAsset(props.bookmark.id, asset.id)
      toast.success(t('toasts.attachments.deleted'))
      invalidateBookmarkQueries()
      props.onChanged?.()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
      throw err
    }
  }

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold uppercase tracking-wide text-text-muted">{t('common.attachments')}</span>
        <div class="flex items-center gap-1.5">
          <input
            ref={el => {
              bannerInputRef = el
            }}
            type="file"
            accept="image/*"
            class="sr-only"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) {
                void handleBannerUpload(file)
              }
            }}
          />
          <Button size="xs" variant="outline" loading={bannerUploading()} onClick={() => bannerInputRef?.click()}>
            <ImagePlus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bannerId() !== null ? t('actions.replace_banner') : t('actions.add_banner')}</span>
          </Button>

          <input
            ref={el => {
              fileInputRef = el
            }}
            type="file"
            class="sr-only"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) {
                void handleAttachFile(file)
              }
            }}
          />
          <Button size="xs" variant="outline" loading={uploading()} onClick={() => fileInputRef?.click()}>
            <Upload class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('preview.attachments.upload_file')}</span>
          </Button>
        </div>
      </div>

      <Show
        when={props.bookmark.assets.length > 0}
        fallback={<p class="text-xs text-text-muted">{t('preview.attachments.none_yet')}</p>}
      >
        <ul class="divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-surface">
          <For each={props.bookmark.assets}>
            {asset => (
              <li class="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <div class="flex min-w-0 items-center gap-2">
                  <Paperclip class="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                  <div class="min-w-0">
                    <p class="truncate font-medium text-text">
                      {asset.fileName ?? t(`preview.attachments.types.${asset.assetType}`)}
                    </p>
                    <p class="text-[11px] text-text-subtle">{t(`preview.attachments.types.${asset.assetType}`)}</p>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <a
                    href={getBookmarkAssetUrl(asset.id, false)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('actions.preview')}
                    class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
                  >
                    <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <a
                    href={getBookmarkAssetUrl(asset.id, true)}
                    aria-label={t('actions.download')}
                    class="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text"
                  >
                    <Download class="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <IconButton
                    size="xs"
                    variant="ghost"
                    label={t('actions.delete')}
                    onClick={() => setDeleteTarget(asset)}
                  >
                    <Trash2 class="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                  </IconButton>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => {
          if (!open) {
            setDeleteTarget(null)
          }
        }}
        destructive
        title={t('preview.attachments.delete_title')}
        description={t('preview.attachments.delete_description')}
        confirmLabel={t('actions.delete')}
        onConfirm={handleDeleteAttachment}
      />
    </div>
  )
}
