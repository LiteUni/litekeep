import { maxQueueDelaySeconds, readAsset, saveAsset, searchBookmarksFts } from '@liteuni/litekeep-core'
import {
  assets,
  AssetTypes,
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTexts,
  importSessions,
  importStagingBookmarks,
  rssFeedsTable,
  users,
} from '@liteuni/litekeep-db/schema'
import { eq } from 'drizzle-orm'
import { unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scheduleDailyBackups } from '../../src/jobs/backup/worker'
import { archiveCompletedImportSessions, processImportStagingBatch } from '../../src/jobs/import/worker'
import { validateUrl } from '../../src/jobs/network'
import { dispatchQueueEnvelope } from '../../src/jobs/queue-handler'
import { handleScheduled } from '../../src/jobs/scheduled-handler'
import { createTestHarness, resetWorkerTestState, signUpAndCreateApiKey } from '../support/app-harness'

function buildMinimalTextPdf(text: string): Uint8Array {
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${21 + text.length} >> stream\nBT /F1 18 Tf 72 720 Td (${text}) Tj ET\nendstream endobj`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const obj of objects) {
    offsets.push(pdf.length)
    pdf += `${obj}\n`
  }
  const xrefStart = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

describe('worker queue jobs and cron handlers', () => {
  beforeEach(async () => {
    await resetWorkerTestState()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('blocks SSRF targets in validateUrl', () => {
    expect(validateUrl('http://127.0.0.1/admin').ok).toBe(false)
    expect(validateUrl('http://localhost:8787/api').ok).toBe(false)
    expect(validateUrl('http://169.254.169.254/latest/meta-data').ok).toBe(false)
    expect(validateUrl('http://[::1]/secret').ok).toBe(false)
    expect(validateUrl('file:///etc/passwd').ok).toBe(false)
    expect(validateUrl('https://example.com/article').ok).toBe(true)
  })

  it('crawls a webpage over HTTP, parses HTML in-isolate, archives it, and enqueues follow-up jobs', async () => {
    const harness = createTestHarness({ CRAWLER_FULL_PAGE_ARCHIVE: 'true', CRAWLER_DOWNLOAD_BANNER_IMAGE: 'false' })
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Crawler User',
      email: 'crawl@example.com',
      password: 'password1234',
    })

    const createRes = await harness.request('/api/v1/bookmarks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'link', url: 'https://example.com/post' }),
    })
    const bookmark = await createRes.json<{ id: string }>()
    harness.queueMessages.length = 0

    const articleHtml =
      '<!doctype html><html><head><title>Example Serverless Article</title><meta name="description" content="Edge crawling works"></head><body><article><h1>Example Serverless Article</h1><p>This article runs inside Cloudflare Workers with linkedom and defuddle without jsdom or monolith.</p></article><script>window.evil=true</script></body></html>'

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(articleHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    })

    await dispatchQueueEnvelope(harness.env, {
      queue: 'link_crawler_queue',
      payload: { bookmarkId: bookmark.id, archiveFullPage: true },
    })

    const link = await harness.db.query.bookmarkLinks.findFirst({ where: eq(bookmarkLinks.id, bookmark.id) })
    expect(link?.crawlStatus).toBe('success')
    expect(link?.title).toBe('Example Serverless Article')
    expect(link?.description).toBe('Edge crawling works')

    const bookmarkAssetsRows = await harness.db.select().from(assets).where(eq(assets.bookmarkId, bookmark.id))
    const archiveRow = bookmarkAssetsRows.find(row => row.assetType === AssetTypes.LINK_FULL_PAGE_ARCHIVE)
    expect(archiveRow).toBeDefined()
    const storedArchive = await readAsset({
      env: harness.env,
      userId: auth.user.id,
      assetId: archiveRow!.id,
    })
    const archivedText = new TextDecoder().decode(storedArchive.asset)
    expect(archivedText).not.toContain('<script')
    expect(archivedText).toContain('Example Serverless Article')

    const queuedNames = harness.queueMessages.map(m => (m.body as { queue: string }).queue)
    expect(queuedNames).toContain('searching_indexing')
    expect(queuedNames).toContain('openai_queue')
  })

  it('extracts PDF text via unpdf and indexes bookmarks into D1 FTS5', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'PDF User',
      email: 'pdf@example.com',
      password: 'password1234',
    })

    const pdfBytes = buildMinimalTextPdf('Hello Serverless PDF')
    const assetId = 'pdf-asset-1'
    await saveAsset({
      env: harness.env,
      userId: auth.user.id,
      assetId,
      asset: pdfBytes,
      metadata: { contentType: 'application/pdf', fileName: 'hello.pdf' },
      quotaApproved: { userId: auth.user.id, approvedSize: pdfBytes.byteLength },
    })

    const bookmarkId = 'pdf-bookmark-1'
    await harness.db.batch([
      harness.db.insert(bookmarks).values({ id: bookmarkId, userId: auth.user.id, type: 'asset', title: 'PDF Doc' }),
      harness.db.insert(assets).values({
        id: assetId,
        bookmarkId,
        userId: auth.user.id,
        assetType: AssetTypes.BOOKMARK_ASSET,
        contentType: 'application/pdf',
        size: pdfBytes.byteLength,
        fileName: 'hello.pdf',
      }),
      harness.db.insert(bookmarkAssets).values({
        id: bookmarkId,
        assetType: 'pdf',
        assetId,
        fileName: 'hello.pdf',
      }),
    ])

    await dispatchQueueEnvelope(harness.env, {
      queue: 'asset_preprocessing_queue',
      payload: { bookmarkId, fixMode: false },
    })

    const assetRow = await harness.db.query.bookmarkAssets.findFirst({ where: eq(bookmarkAssets.id, bookmarkId) })
    expect(assetRow?.content).toContain('Hello Serverless PDF')

    await dispatchQueueEnvelope(harness.env, {
      queue: 'searching_indexing',
      payload: { bookmarkId, type: 'index' },
    })

    const hits = await searchBookmarksFts(harness.env.DB, {
      userId: auth.user.id,
      query: 'Serverless PDF',
    })
    expect(hits.hits.map(h => h.id)).toContain(bookmarkId)
  })

  it('handles video webhook skip and download into R2', async () => {
    const harness = createTestHarness({
      CRAWLER_VIDEO_DOWNLOAD: 'true',
      VIDEO_DOWNLOADER_URL: 'https://video.example.com/download',
      VIDEO_DOWNLOADER_TOKEN: 'secret-tok',
    })
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Video User',
      email: 'video@example.com',
      password: 'password1234',
    })

    const createRes = await harness.request('/api/v1/bookmarks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'link', url: 'https://example.com/video' }),
    })
    const bookmark = await createRes.json<{ id: string }>()

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 'skipped' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    await dispatchQueueEnvelope(harness.env, {
      queue: 'video_worker_queue',
      payload: { bookmarkId: bookmark.id, url: 'https://example.com/video' },
    })
    expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer secret-tok' })

    const fakeMp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50])
    fetchSpy.mockResolvedValueOnce(new Response(fakeMp4, { status: 200, headers: { 'Content-Type': 'video/mp4' } }))
    await dispatchQueueEnvelope(harness.env, {
      queue: 'video_worker_queue',
      payload: { bookmarkId: bookmark.id, url: 'https://example.com/video' },
    })

    const videoRows = await harness.db.select().from(assets).where(eq(assets.bookmarkId, bookmark.id))
    expect(videoRows.some(row => row.assetType === AssetTypes.LINK_VIDEO)).toBe(true)
  })

  it('creates an fflate backup zip in R2 containing bookmarks.json and assets, and caps cron delaySeconds', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Backup User',
      email: 'backup@example.com',
      password: 'password1234',
    })
    const headers = { Authorization: `Bearer ${auth.apiKey}`, 'Content-Type': 'application/json' }

    await harness.request('/api/v1/bookmarks', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'text', text: 'Backup me' }),
    })

    const noteBytes = new TextEncoder().encode('attached-bytes')
    await saveAsset({
      env: harness.env,
      userId: auth.user.id,
      assetId: 'att-1',
      asset: noteBytes,
      metadata: { contentType: 'text/plain', fileName: 'note.txt' },
      quotaApproved: { userId: auth.user.id, approvedSize: noteBytes.byteLength },
    })
    await harness.db.insert(assets).values({
      id: 'att-1',
      userId: auth.user.id,
      assetType: AssetTypes.UNKNOWN,
      contentType: 'text/plain',
      size: noteBytes.byteLength,
      fileName: 'note.txt',
    })

    const backupRes = await harness.request('/api/v1/backups', { method: 'POST', headers })
    const backup = await backupRes.json<{ id: string }>()

    await dispatchQueueEnvelope(harness.env, {
      queue: 'backup_queue',
      payload: { userId: auth.user.id, backupId: backup.id },
    })

    const dlRes = await harness.request(`/api/v1/backups/${backup.id}/download`, { headers })
    expect(dlRes.status).toBe(200)
    const zipBytes = new Uint8Array(await dlRes.arrayBuffer())
    // ZIP local file header signature ("PK\x03\x04")
    expect(Array.from(zipBytes.slice(0, 4))).toEqual([80, 75, 3, 4])

    const unzipped = unzipSync(zipBytes)
    expect(Object.keys(unzipped)).toContain('bookmarks.json')
    expect(new TextDecoder().decode(unzipped['bookmarks.json'])).toContain('Backup me')
    expect(new TextDecoder().decode(unzipped['assets/att-1-note.txt'])).toBe('attached-bytes')

    await harness.db
      .update(users)
      .set({ backupsEnabled: true, backupsFrequency: 'daily' })
      .where(eq(users.id, auth.user.id))
    harness.queueMessages.length = 0
    await scheduleDailyBackups(harness.env, harness.db, new Date('2026-12-20T00:00:00Z'))
    expect(harness.queueMessages).toHaveLength(1)
    expect(harness.queueMessages[0].delaySeconds ?? 0).toBeLessThanOrEqual(maxQueueDelaySeconds)
  })

  it('processes stateless import batches and dispatches cron handlers cleanly', async () => {
    const harness = createTestHarness()
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Import User',
      email: 'import@example.com',
      password: 'password1234',
    })

    await harness.db
      .update(users)
      .set({ backupsEnabled: true, backupsFrequency: 'daily' })
      .where(eq(users.id, auth.user.id))

    await harness.db.insert(importSessions).values({
      id: 'sess-1',
      userId: auth.user.id,
      name: 'Batch',
      status: 'pending',
      totalBookmarks: 12,
    })
    for (let idx = 0; idx < 12; idx++) {
      await harness.db.insert(importStagingBookmarks).values({
        id: `stg-${idx}`,
        importSessionId: 'sess-1',
        type: 'text',
        content: `Imported note ${idx}`,
        status: 'pending',
      })
    }
    await harness.db.insert(rssFeedsTable).values({
      id: 'feed-1',
      userId: auth.user.id,
      name: 'Hourly Feed',
      url: 'https://example.com/rss.xml',
      enabled: true,
    })

    harness.queueMessages.length = 0
    await handleScheduled(
      {
        cron: '*/5 * * * *',
        scheduledTime: Date.parse('2026-12-20T01:00:00Z'),
        noRetry: () => {},
      },
      harness.env,
    )
    const queuesAtTopOfHour = harness.queueMessages.map(m => (m.body as { queue: string }).queue)
    expect(queuesAtTopOfHour).toContain('import_batch_queue')
    expect(queuesAtTopOfHour).toContain('feed_queue')

    harness.queueMessages.length = 0
    await handleScheduled(
      {
        cron: '0 0 * * *',
        scheduledTime: Date.parse('2026-12-20T00:00:00Z'),
        noRetry: () => {},
      },
      harness.env,
    )
    expect(harness.queueMessages.map(m => (m.body as { queue: string }).queue)).toContain('backup_queue')

    // Idle import sweep short-circuits cleanly and daily archive helper runs independently
    await harness.db.delete(importSessions)
    const idleSweep = await processImportStagingBatch(harness.env, harness.db)
    expect(idleSweep).toEqual({ processed: 0, reset: 0, archived: 0, reEnqueued: false })

    const oldCompletedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    await harness.db.insert(importSessions).values({
      id: 'sess-old',
      userId: auth.user.id,
      name: 'Old',
      status: 'completed',
      totalBookmarks: 0,
      completedAt: oldCompletedAt,
    })
    const archivedCount = await archiveCompletedImportSessions(harness.db)
    expect(archivedCount).toBe(1)
  })

  it('clears pending statuses without retrying on remote-only AI and Vectorize errors', async () => {
    const remoteAi = {
      run: vi.fn(async () => {
        throw new Error('Binding AI needs to be run remotely')
      }),
    }
    const remoteVectorize = {
      upsert: vi.fn(async () => {
        throw new Error('Binding VECTORIZE needs to be run remotely')
      }),
      query: vi.fn(async () => ({ count: 0, matches: [] })),
      deleteByIds: vi.fn(async () => ({ count: 0 })),
      describe: vi.fn(async () => ({})),
    }
    const harness = createTestHarness({
      AI: remoteAi,
      VECTORIZE: remoteVectorize,
      EMBEDDING_ENABLE_AUTO_INDEXING: 'true',
      INFERENCE_ENABLE_AUTO_TAGGING: 'true',
      INFERENCE_ENABLE_AUTO_SUMMARIZATION: 'true',
    })
    const auth = await signUpAndCreateApiKey(harness, {
      name: 'Remote Only',
      email: 'remote@example.com',
      password: 'password1234',
    })
    const bookmarkId = 'remote-bm-1'
    await harness.db.batch([
      harness.db.insert(bookmarks).values({
        id: bookmarkId,
        userId: auth.user.id,
        type: 'text',
        title: 'Offline test',
        taggingStatus: 'pending',
        summarizationStatus: 'pending',
        embeddingStatus: 'pending',
      }),
      harness.db.insert(bookmarkTexts).values({
        id: bookmarkId,
        text: 'Sample text to trigger tagging, summarization, and embedding against remote-only bindings',
      }),
    ])

    await expect(
      dispatchQueueEnvelope(harness.env, {
        queue: 'openai_queue',
        payload: { bookmarkId, type: 'tag' },
      }),
    ).resolves.toBeUndefined()
    await expect(
      dispatchQueueEnvelope(harness.env, {
        queue: 'openai_queue',
        payload: { bookmarkId, type: 'summarize' },
      }),
    ).resolves.toBeUndefined()
    await expect(
      dispatchQueueEnvelope(harness.env, {
        queue: 'embeddings_queue',
        payload: { bookmarkId, type: 'embed', runTaggingOnComplete: false },
      }),
    ).resolves.toBeUndefined()

    const row = await harness.db.query.bookmarks.findFirst({ where: eq(bookmarks.id, bookmarkId) })
    expect(remoteAi.run).toHaveBeenCalledTimes(3)
    expect(row?.taggingStatus).toBeNull()
    expect(row?.summarizationStatus).toBeNull()
    expect(row?.embeddingStatus).toBeNull()
  })
})
