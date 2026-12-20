import type { AuthedContext } from '@liteuni/litekeep-core'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  AppError,
  QuotaService,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  badRequest,
  newAssetId,
  saveAsset,
} from '@liteuni/litekeep-core'
import { AssetTypes, assets } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { fileTypeFromBlob, supportedMimeTypes } from 'file-type'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'

/** Middleware limiting multipart upload body size using the per-request env limit */
export const uploadBodyLimit = createMiddleware<{ Bindings: LitekeepEnv }>(async (c, next) => {
  const maxUploadSizeBytes = getServerConfig(c.env).maxAssetSizeMb * 1024 * 1024
  return bodyLimit({
    maxSize: maxUploadSizeBytes + 1024 * 1024,
    onError: ctx =>
      ctx.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Asset is too big', message: 'Asset is too big' }, 413),
  })(c, next)
})

/** Validates MIME type, size, and storage quota, then persists an uploaded file directly to R2 */
export async function uploadAsset(
  ctx: AuthedContext,
  formData: { file?: File; image?: File },
): Promise<{
  assetId: string
  contentType: string
  fileName: string
  size: number
}> {
  const data = formData.file ?? formData.image
  if (!data) {
    throw badRequest('File is required')
  }

  const maxUploadSizeBytes = getServerConfig(ctx.env).maxAssetSizeMb * 1024 * 1024
  const detectedType = await fileTypeFromBlob(data)
  const fallbackType = data.type.trim().length > 0 ? data.type : null
  // Reject MIME spoofing when the client claims a sniffable binary type whose magic bytes do not match
  if (fallbackType !== null && supportedMimeTypes.has(fallbackType) && detectedType === undefined) {
    throw badRequest('Unsupported asset type')
  }
  const contentType = detectedType?.mime ?? fallbackType ?? 'application/octet-stream'

  const fileName = data.name.replace(/[^\x20-\x7E]/g, '_')
  if (!SUPPORTED_UPLOAD_ASSET_TYPES.has(contentType)) {
    throw badRequest('Unsupported asset type')
  }
  if (data.size > maxUploadSizeBytes) {
    throw new AppError('BAD_REQUEST', 'Asset is too big', { status: 413 })
  }

  const bytes = new Uint8Array(await data.arrayBuffer())
  const quotaApproved = await QuotaService.checkStorageQuota(ctx.db, ctx.user.id, bytes.byteLength, ctx.env)
  const assetId = newAssetId()

  await saveAsset({
    env: ctx.env,
    userId: ctx.user.id,
    assetId,
    asset: bytes,
    metadata: { contentType, fileName },
    quotaApproved,
  })

  await ctx.db.insert(assets).values({
    id: assetId,
    assetType: AssetTypes.UNKNOWN,
    bookmarkId: null,
    userId: ctx.user.id,
    contentType,
    size: bytes.byteLength,
    fileName,
  })

  return {
    assetId,
    contentType,
    size: bytes.byteLength,
    fileName,
  }
}
