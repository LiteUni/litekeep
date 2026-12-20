import { assetsApi, bookmarksApi } from '@/api'
import { toast } from '@/components/ui'
import { invalidateBookmarkQueries, showApiErrorToast } from './normalize'

export async function uploadBookmarkFiles(
  files: File[],
  options: {
    savedMessage: string
    errorFallback: string
    onProgress?: (percent: number | null) => void
  },
): Promise<boolean> {
  if (files.length === 0) {
    return false
  }
  options.onProgress?.(0)
  try {
    for (const file of files) {
      await bookmarksApi.upload({
        file,
        source: 'web',
        onProgress: percent => options.onProgress?.(percent),
      })
    }
    toast.success(options.savedMessage)
    invalidateBookmarkQueries()
    return true
  } catch (err) {
    showApiErrorToast(err, options.errorFallback)
    return false
  } finally {
    options.onProgress?.(null)
  }
}

export async function uploadOrReplaceBanner(
  bookmarkId: string,
  file: File,
  existingBannerId: string | null,
): Promise<void> {
  const uploaded = await assetsApi.upload(file)
  if (existingBannerId !== null) {
    await bookmarksApi.replaceAsset(bookmarkId, existingBannerId, uploaded.assetId)
  } else {
    await bookmarksApi.attachAsset(bookmarkId, {
      id: uploaded.assetId,
      assetType: 'bannerImage',
    })
  }
  invalidateBookmarkQueries()
}
