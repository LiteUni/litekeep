import type { AuthedContext } from '@liteuni/litekeep-core'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  AppError,
  QuotaService,
  SUPPORTED_UPLOAD_ASSET_TYPES,
  badRequest,
  newAssetId,
  saveAssetFromFile,
} from '@liteuni/litekeep-core'
import { AssetTypes, assets } from '@liteuni/litekeep-db/schema'
import serverConfig from '@liteuni/litekeep-shared/config'
import { fileTypeFromBlob, supportedMimeTypes } from 'file-type'
import { bodyLimit } from 'hono/body-limit'

const maxUploadSizeBytes = serverConfig.maxAssetSizeMb * 1024 * 1024

// Add 1 MiB headroom for multipart framing while enforcing the exact asset limit in uploadAsset
/** Middleware limiting multipart upload body size before buffering */
export const uploadBodyLimit = bodyLimit({
  maxSize: maxUploadSizeBytes + 1024 * 1024,
  onError: c => c.json({ code: 'PAYLOAD_TOO_LARGE', error: 'Asset is too big', message: 'Asset is too big' }, 413),
})

function webStreamToNode(webStream: ReadableStream<Uint8Array>): Readable {
  return Readable.fromWeb(webStream as Parameters<typeof Readable.fromWeb>[0])
}

export function toWebReadableStream(nodeStream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
}

/** Validates MIME type, size, and storage quota, then persists an uploaded file as an unattached asset */
export async function uploadAsset(
  user: AuthedContext['user'],
  db: AuthedContext['db'],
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

  const quotaApproved = await QuotaService.checkStorageQuota(db, user.id, data.size)

  let tempFilePath: string | undefined

  try {
    const assetId = newAssetId()
    tempFilePath = path.join(os.tmpdir(), `litekeep-upload-${assetId}`)
    await pipeline(webStreamToNode(data.stream()), fs.createWriteStream(tempFilePath))
    const [assetDb] = await db
      .insert(assets)
      .values({
        id: assetId,
        assetType: AssetTypes.UNKNOWN,
        bookmarkId: null,
        userId: user.id,
        contentType,
        size: data.size,
        fileName,
      })
      .returning()

    await saveAssetFromFile({
      userId: user.id,
      assetId: assetDb.id,
      assetPath: tempFilePath,
      metadata: { contentType, fileName },
      quotaApproved,
    })

    return {
      assetId: assetDb.id,
      contentType,
      size: data.size,
      fileName,
    }
  } finally {
    if (
      tempFilePath !== undefined &&
      (await fs.promises
        .access(tempFilePath)
        .then(() => true)
        .catch(() => false))
    ) {
      await fs.promises.unlink(tempFilePath).catch(() => ({}))
    }
  }
}
