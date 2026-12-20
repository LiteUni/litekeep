import type { AssetPreprocessingRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import {
  EmbeddingsQueue,
  newAssetId,
  OpenAIQueue,
  QuotaService,
  readAsset,
  saveAsset,
  StorageQuotaError,
  triggerSearchReindex,
} from '@liteuni/litekeep-core'
import { assets, AssetTypes, bookmarkAssets, bookmarks } from '@liteuni/litekeep-db/schema'
import { getServerConfig, isBrowserConfigured } from '@liteuni/litekeep-shared/config'
import { buildOCRMessages, InferenceClientFactory, isRemoteOnlyBindingError } from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'
import { eq } from 'drizzle-orm'
import { extractText, getDocumentProxy } from 'unpdf'
import { bytesToBase64 } from '../../utils/encoding'
import { logInferenceCacheStats } from '../../utils/inference-cache'
import { withBrowserPage } from '../crawler/browser'
import { clearPendingBookmarkStatuses } from '../job-utils'

async function extractImageText(
  env: LitekeepEnv,
  bookmarkId: string,
  bytes: Uint8Array,
  contentType: string,
  abortSignal: AbortSignal,
): Promise<string | null> {
  const inferenceClient = InferenceClientFactory.build(env)
  if (!inferenceClient) {
    logger.debug('[assetPreprocessing] No inference client configured, skipping image OCR')
    return null
  }
  const ocrMessages = buildOCRMessages()
  let response
  try {
    response = await inferenceClient.inferFromImage(ocrMessages.user, contentType, bytesToBase64(bytes), {
      schema: null,
      systemPrompt: ocrMessages.system,
      cacheKey: 'litekeep:ocr:v1',
      abortSignal,
    })
  } catch (error) {
    if (isRemoteOnlyBindingError(error)) {
      logger.warn('[assetPreprocessing] Skipping image OCR: binding requires remote mode')
      return null
    }
    throw error
  }
  logInferenceCacheStats('ocr', bookmarkId, response)
  const extracted = response.response.trim()
  return extracted.length > 0 ? extracted : null
}

async function renderPdfFirstPageScreenshot(env: LitekeepEnv, pdfBytes: Uint8Array): Promise<Uint8Array | null> {
  if (!isBrowserConfigured(env)) {
    return null
  }
  try {
    const dataUrl = `data:application/pdf;base64,${bytesToBase64(pdfBytes)}`
    return await withBrowserPage(env, { javaScriptEnabled: true }, async page => {
      await page.setViewport({ width: 768, height: 1024 })
      await page.goto(dataUrl, { waitUntil: 'load', timeoutMs: 15_000 })
      return page.screenshot({ type: 'png', fullPage: false, timeoutMs: 10_000 })
    })
  } catch (error) {
    logger.warn(
      `[assetPreprocessing] Skipping PDF screenshot: ${error instanceof Error ? error.message : String(error)}`,
    )
    return null
  }
}

async function savePdfScreenshot(
  env: LitekeepEnv,
  db: DB,
  bookmark: { id: string; userId: string },
  bytes: Uint8Array,
): Promise<boolean> {
  const screenshot = await renderPdfFirstPageScreenshot(env, bytes)
  if (!screenshot || screenshot.byteLength === 0) {
    return false
  }
  try {
    const quotaApproved = await QuotaService.checkStorageQuota(db, bookmark.userId, screenshot.byteLength, env)
    const assetId = newAssetId()
    await saveAsset({
      env,
      userId: bookmark.userId,
      assetId,
      asset: screenshot,
      metadata: { contentType: 'image/png', fileName: 'screenshot.png' },
      quotaApproved,
    })
    await db.insert(assets).values({
      id: assetId,
      bookmarkId: bookmark.id,
      userId: bookmark.userId,
      assetType: AssetTypes.ASSET_SCREENSHOT,
      contentType: 'image/png',
      size: screenshot.byteLength,
      fileName: 'screenshot.png',
    })
    return true
  } catch (error) {
    if (!(error instanceof StorageQuotaError)) {
      logger.error(
        `[assetPreprocessing] Failed to save PDF screenshot: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    return false
  }
}

async function processImageAsset(
  env: LitekeepEnv,
  db: DB,
  bookmarkId: string,
  existingContent: string | null,
  bytes: Uint8Array,
  contentType: string,
  fixMode: boolean,
  abortSignal: AbortSignal,
): Promise<boolean> {
  const alreadyHasText = existingContent !== null && existingContent.length > 0
  if (alreadyHasText && fixMode) {
    return false
  }
  const text = await extractImageText(env, bookmarkId, bytes, contentType, abortSignal)
  if (text === null) {
    return false
  }
  await db.update(bookmarkAssets).set({ content: text, metadata: null }).where(eq(bookmarkAssets.id, bookmarkId))
  return true
}

async function processPdfAsset(
  env: LitekeepEnv,
  db: DB,
  bookmark: { id: string; userId: string; asset: { content: string | null }; assets: { assetType: string }[] },
  bytes: Uint8Array,
  fixMode: boolean,
): Promise<boolean> {
  const needsText = !fixMode || bookmark.asset.content === null || bookmark.asset.content.length === 0
  const needsScreenshot = !fixMode || !bookmark.assets.some(a => a.assetType === AssetTypes.ASSET_SCREENSHOT)
  let changed = false

  if (needsText) {
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const { text } = await extractText(pdf, { mergePages: true })
    const cleaned = text.trim()
    if (cleaned.length > 0) {
      await db
        .update(bookmarkAssets)
        .set({ content: cleaned, metadata: null })
        .where(eq(bookmarkAssets.id, bookmark.id))
      changed = true
    }
  }

  if (needsScreenshot) {
    changed = (await savePdfScreenshot(env, db, bookmark, bytes)) || changed
  }
  return changed
}

export async function runAssetPreprocessingJob(
  env: LitekeepEnv,
  db: DB,
  payload: AssetPreprocessingRequest,
  options: { attempt?: number; maxRetries?: number } = {},
): Promise<void> {
  const { bookmarkId, fixMode } = payload
  const attempt = options.attempt ?? 0
  const maxRetries = options.maxRetries ?? 5
  const config = getServerConfig(env)
  const abortSignal = AbortSignal.timeout(config.assetPreprocessing.jobTimeoutSec * 1000)

  try {
    const bookmark = await db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      with: { asset: true, assets: true },
    })
    if (!bookmark) {
      throw new Error(`[assetPreprocessing] Bookmark "${bookmarkId}" not found`)
    }
    const bookmarkAsset = bookmark.asset
    if (bookmarkAsset === null) {
      throw new Error(`[assetPreprocessing] Bookmark "${bookmarkId}" is not an asset`)
    }

    const { asset: bytes, metadata } = await readAsset({
      env,
      userId: bookmark.userId,
      assetId: bookmarkAsset.assetId,
    })

    const anythingChanged =
      bookmarkAsset.assetType === 'image'
        ? await processImageAsset(
            env,
            db,
            bookmarkId,
            bookmarkAsset.content,
            bytes,
            metadata.contentType,
            fixMode,
            abortSignal,
          )
        : await processPdfAsset(env, db, { ...bookmark, asset: bookmarkAsset }, bytes, fixMode)

    if (!fixMode || anythingChanged) {
      const enqueueOpts = { groupId: bookmark.userId }
      if (config.embedding.enableAutoIndexing) {
        await EmbeddingsQueue.enqueue(env, { bookmarkId, type: 'embed', runTaggingOnComplete: true }, enqueueOpts)
      } else {
        await OpenAIQueue.enqueue(env, { bookmarkId, type: 'tag' }, enqueueOpts)
      }
      await OpenAIQueue.enqueue(env, { bookmarkId, type: 'summarize' }, enqueueOpts)
      await triggerSearchReindex(env, bookmarkId, enqueueOpts)
    }
  } catch (error) {
    if (attempt >= maxRetries) {
      await db.batch([...clearPendingBookmarkStatuses(db, bookmarkId)]).catch(() => undefined)
    }
    throw error
  }
}
