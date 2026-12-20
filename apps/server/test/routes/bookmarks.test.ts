import { bookmarkLinks, bookmarks as bookmarksTable, highlights } from '@liteuni/litekeep-db/schema'
import { PluginManager, PluginType } from '@liteuni/litekeep-shared/plugins'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createTestServer, testPngBytes } from '../support/app-harness'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

describe('bookmarks, highlights, and export routes', () => {
  it('supports bookmark crud, deduplication, bulk actions, check-url, broken links, and export', async () => {
    const { db, app, signUp } = await createTestServer()
    const { cookie } = await signUp({
      name: 'Bookmark User',
      email: 'bookmarks@example.com',
      password: 'password123',
    })

    const jsonHeaders = { 'Content-Type': 'application/json', Cookie: cookie }

    const createLinkRes = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        type: 'link',
        url: 'https://example.com/article',
        title: 'Example Article',
      }),
    })
    expect(createLinkRes.status).toBe(201)
    const linkBookmark = (await createLinkRes.json()) as { id: string; title: string; alreadyExists?: boolean }
    expect(linkBookmark.alreadyExists).toBe(false)

    const duplicateLinkRes = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        type: 'link',
        url: 'https://example.com/article',
        title: 'Updated Title',
      }),
    })
    expect(duplicateLinkRes.status).toBe(200)
    const dupBody = (await duplicateLinkRes.json()) as { id: string; alreadyExists?: boolean }
    expect(dupBody.id).toBe(linkBookmark.id)
    expect(dupBody.alreadyExists).toBe(true)

    const createTextRes = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        type: 'text',
        text: 'Quick note about sqlite search',
        title: 'Note Bookmark',
      }),
    })
    expect(createTextRes.status).toBe(201)
    const textBookmark = (await createTextRes.json()) as { id: string }

    const listPage1 = await app.request('http://localhost:3000/api/v1/bookmarks?limit=1', {
      headers: { Cookie: cookie },
    })
    expect(listPage1.status).toBe(200)
    const page1Body = (await listPage1.json()) as { bookmarks: { id: string }[]; nextCursor: string | null }
    expect(page1Body.bookmarks).toHaveLength(1)
    expect(page1Body.nextCursor).not.toBeNull()

    const listPage2 = await app.request(
      `http://localhost:3000/api/v1/bookmarks?limit=1&cursor=${encodeURIComponent(page1Body.nextCursor!)}`,
      { headers: { Cookie: cookie } },
    )
    expect(listPage2.status).toBe(200)
    const page2Body = (await listPage2.json()) as { bookmarks: { id: string }[] }
    expect(page2Body.bookmarks).toHaveLength(1)
    expect(page2Body.bookmarks[0]?.id).not.toBe(page1Body.bookmarks[0]?.id)

    const checkUrlRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/check-url?url=${encodeURIComponent('https://example.com/article')}`,
      { headers: { Cookie: cookie } },
    )
    expect(checkUrlRes.status).toBe(200)
    expect(await checkUrlRes.json()).toEqual({ bookmarkId: linkBookmark.id })

    const patchRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${linkBookmark.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ favourited: true, note: 'Important note' }),
    })
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json()) as { favourited: boolean }).toMatchObject({
      favourited: true,
      note: 'Important note',
    })

    const bulkUpdateRes = await app.request('http://localhost:3000/api/v1/bookmarks/bulk', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        bookmarkIds: [linkBookmark.id, textBookmark.id],
        archived: true,
      }),
    })
    expect(bulkUpdateRes.status).toBe(200)
    expect(await bulkUpdateRes.json()).toEqual({ updatedCount: 2 })

    const sqliteFavSearch = await app.request(
      'http://localhost:3000/api/v1/bookmarks/search?q=is%3Afav&limit=30&sortOrder=relevance&searchMode=fts&includeContent=true',
      {
        headers: { Cookie: cookie },
      },
    )
    expect(sqliteFavSearch.status).toBe(200)
    const favSearchBody = (await sqliteFavSearch.json()) as { bookmarks: { id: string }[] }
    expect(favSearchBody.bookmarks.map(b => b.id)).toEqual([linkBookmark.id])

    const sqliteTextSearch = await app.request(
      'http://localhost:3000/api/v1/bookmarks/search?q=sqlite&searchMode=fts',
      {
        headers: { Cookie: cookie },
      },
    )
    expect(sqliteTextSearch.status).toBe(200)
    const sqliteTextBody = (await sqliteTextSearch.json()) as { bookmarks: { id: string }[] }
    expect(sqliteTextBody.bookmarks.map(b => b.id)).toEqual([textBookmark.id])

    const originalGetClient = PluginManager.getClient.bind(PluginManager)
    const searchSpy = vi.spyOn(PluginManager, 'getClient').mockImplementation(async type => {
      if (type === PluginType.Search) {
        return {
          addDocuments: async () => {},
          deleteDocuments: async () => {},
          deleteUserDocuments: async () => {},
          clearIndex: async () => {},
          search: async () => ({ hits: [{ id: textBookmark.id, score: 1 }], totalHits: 1, processingTimeMs: 1 }),
        }
      }
      return originalGetClient(type)
    })

    try {
      const searchRes = await app.request('http://localhost:3000/api/v1/bookmarks/search?q=sqlite&searchMode=fts', {
        headers: { Cookie: cookie },
      })
      expect(searchRes.status).toBe(200)
      const searchBody = (await searchRes.json()) as { bookmarks: { id: string }[] }
      expect(searchBody.bookmarks.some(b => b.id === textBookmark.id)).toBe(true)
    } finally {
      searchSpy.mockRestore()
    }

    await db
      .update(bookmarkLinks)
      .set({ crawlStatus: 'failure', crawlStatusCode: 404 })
      .where(eq(bookmarkLinks.id, linkBookmark.id))

    const brokenRes = await app.request('http://localhost:3000/api/v1/bookmarks/broken-links', {
      headers: { Cookie: cookie },
    })
    expect(brokenRes.status).toBe(200)
    const brokenBody = (await brokenRes.json()) as { bookmarks: { id: string; statusCode: number | null }[] }
    expect(brokenBody.bookmarks).toHaveLength(1)
    expect(brokenBody.bookmarks[0]?.id).toBe(linkBookmark.id)

    const exportJsonRes = await app.request('http://localhost:3000/api/v1/bookmarks/export?format=json', {
      headers: { Cookie: cookie },
    })
    expect(exportJsonRes.status).toBe(200)
    expect(exportJsonRes.headers.get('Content-Type')).toContain('application/json')
    const exportData = (await exportJsonRes.json()) as { bookmarks: unknown[] }
    expect(exportData.bookmarks.length).toBeGreaterThanOrEqual(2)

    const exportHtmlRes = await app.request('http://localhost:3000/api/v1/bookmarks/export?format=netscape', {
      headers: { Cookie: cookie },
    })
    expect(exportHtmlRes.status).toBe(200)
    expect(await exportHtmlRes.text()).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>')

    const bulkDeleteRes = await app.request('http://localhost:3000/api/v1/bookmarks/bulk', {
      method: 'DELETE',
      headers: jsonHeaders,
      body: JSON.stringify({ bookmarkIds: [textBookmark.id] }),
    })
    expect(bulkDeleteRes.status).toBe(200)
    expect(await bulkDeleteRes.json()).toEqual({ deletedCount: 1 })

    const deleteSingleRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${linkBookmark.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(deleteSingleRes.status).toBe(204)

    const missingGet = await app.request(`http://localhost:3000/api/v1/bookmarks/${linkBookmark.id}`, {
      headers: { Cookie: cookie },
    })
    expect(missingGet.status).toBe(404)
  })

  it('handles multipart upload, singlefile, tags, assets, highlights, reading progress, and readable content', async () => {
    const { db, app, signUp } = await createTestServer()
    const { cookie } = await signUp({
      name: 'Media User',
      email: 'media@example.com',
      password: 'password123',
    })
    const jsonHeaders = { 'Content-Type': 'application/json', Cookie: cookie }

    const uploadForm = new FormData()
    uploadForm.append('file', new File([testPngBytes], 'pixel.png', { type: 'image/png' }))
    uploadForm.append('title', 'Uploaded PNG')
    uploadForm.append('archived', 'false')

    const uploadRes = await app.request('http://localhost:3000/api/v1/bookmarks/upload', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: uploadForm,
    })
    expect(uploadRes.status).toBe(201)
    const uploadedBookmark = (await uploadRes.json()) as {
      id: string
      content: { type: string; assetType: string; assetId: string }
    }
    expect(uploadedBookmark.content.type).toBe('asset')
    expect(uploadedBookmark.content.assetType).toBe('image')

    const spoofForm = new FormData()
    spoofForm.append('file', new File(['not really a png'], 'fake.png', { type: 'image/png' }))
    const spoofRes = await app.request('http://localhost:3000/api/v1/bookmarks/upload', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: spoofForm,
    })
    expect(spoofRes.status).toBe(400)

    const singlefileForm = new FormData()
    singlefileForm.append('url', 'https://example.com/saved-page')
    singlefileForm.append(
      'file',
      new File(['<html><body>Saved page</body></html>'], 'page.html', { type: 'text/html' }),
    )

    const singlefileRes = await app.request('http://localhost:3000/api/v1/bookmarks/singlefile', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: singlefileForm,
    })
    expect(singlefileRes.status).toBe(201)
    const sfBookmark = (await singlefileRes.json()) as { id: string }

    const singlefileOverwriteForm = new FormData()
    singlefileOverwriteForm.append('url', 'https://example.com/saved-page')
    singlefileOverwriteForm.append(
      'file',
      new File(['<html><body>Updated page</body></html>'], 'page.html', { type: 'text/html' }),
    )
    const overwriteRes = await app.request('http://localhost:3000/api/v1/bookmarks/singlefile?ifexists=overwrite', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: singlefileOverwriteForm,
    })
    expect(overwriteRes.status).toBe(200)

    const attachTagsRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/tags`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ tags: [{ tagName: 'reading' }, { tagName: 'archive' }] }),
    })
    expect(attachTagsRes.status).toBe(200)
    const attachedBody = (await attachTagsRes.json()) as { attached: string[] }
    expect(attachedBody.attached).toHaveLength(2)

    const detachTagsRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/tags`, {
      method: 'DELETE',
      headers: jsonHeaders,
      body: JSON.stringify({ tags: [{ tagId: attachedBody.attached[0] }] }),
    })
    expect(detachTagsRes.status).toBe(200)
    expect(await detachTagsRes.json()).toEqual({ detached: [attachedBody.attached[0]] })

    const secondAssetForm = new FormData()
    secondAssetForm.append('file', new File([testPngBytes], 'extra.png', { type: 'image/png' }))
    const extraAssetRes = await app.request('http://localhost:3000/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: secondAssetForm,
    })
    expect(extraAssetRes.status).toBe(201)
    const { assetId: extraAssetId } = (await extraAssetRes.json()) as { assetId: string }

    const attachAssetRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/assets`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ id: extraAssetId, assetType: 'bannerImage' }),
    })
    expect(attachAssetRes.status).toBe(201)

    const replacementForm = new FormData()
    replacementForm.append('file', new File([testPngBytes], 'replacement.png', { type: 'image/png' }))
    const replacementAssetRes = await app.request('http://localhost:3000/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: replacementForm,
    })
    const { assetId: replacementAssetId } = (await replacementAssetRes.json()) as { assetId: string }

    const replaceAssetRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/assets/${extraAssetId}`,
      {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ assetId: replacementAssetId }),
      },
    )
    expect(replaceAssetRes.status).toBe(204)

    const detachAssetRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/assets/${replacementAssetId}`,
      { method: 'DELETE', headers: { Cookie: cookie } },
    )
    expect(detachAssetRes.status).toBe(204)

    const progressPut = await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/reading-progress`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ readingProgressOffset: 120, readingProgressPercent: 45 }),
    })
    expect(progressPut.status).toBe(204)

    const progressGet = await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/reading-progress`, {
      headers: { Cookie: cookie },
    })
    expect(progressGet.status).toBe(200)
    expect(await progressGet.json()).toMatchObject({
      readingProgressOffset: 120,
      readingProgressPercent: 45,
    })

    const longMarkdown = `${'First paragraph text.\n\n'.repeat(10)}${'Second paragraph text.\n\n'.repeat(10)}`
    await db.update(bookmarkLinks).set({ htmlContent: longMarkdown }).where(eq(bookmarkLinks.id, sfBookmark.id))

    const contentPage1 = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/content?format=markdown&maxChars=120`,
      { headers: { Cookie: cookie } },
    )
    expect(contentPage1.status).toBe(200)
    expect(contentPage1.headers.get('ETag')).not.toBeNull()
    const content1Body = (await contentPage1.json()) as { nextCursor: string | null; truncated: boolean }
    expect(content1Body.truncated).toBe(true)
    expect(content1Body.nextCursor).not.toBeNull()

    const badCursorRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/content?cursor=not-a-cursor`,
      { headers: { Cookie: cookie } },
    )
    expect(badCursorRes.status).toBe(400)

    await db.update(bookmarksTable).set({ note: 'unrelated' }).where(eq(bookmarksTable.id, sfBookmark.id))
    await db
      .update(bookmarkLinks)
      .set({ htmlContent: 'Changed content body' })
      .where(eq(bookmarkLinks.id, sfBookmark.id))

    const changedContentRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/content?format=markdown&cursor=${encodeURIComponent(content1Body.nextCursor!)}`,
      { headers: { Cookie: cookie } },
    )
    expect(changedContentRes.status).toBe(409)

    const createHighlightRes = await app.request('http://localhost:3000/api/v1/highlights', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        bookmarkId: sfBookmark.id,
        startOffset: 0,
        endOffset: 5,
        color: 'yellow',
        text: 'Saved',
        note: 'Key quote',
      }),
    })
    expect(createHighlightRes.status).toBe(201)
    const createdHighlight = (await createHighlightRes.json()) as { id: string }

    const bookmarkHighlightsRes = await app.request(
      `http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/highlights`,
      { headers: { Cookie: cookie } },
    )
    expect(bookmarkHighlightsRes.status).toBe(200)
    expect(((await bookmarkHighlightsRes.json()) as { highlights: { id: string }[] }).highlights).toHaveLength(1)

    const patchHighlightRes = await app.request(`http://localhost:3000/api/v1/highlights/${createdHighlight.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ color: 'blue', note: 'Updated quote' }),
    })
    expect(patchHighlightRes.status).toBe(200)

    const searchHighlightsRes = await app.request('http://localhost:3000/api/v1/highlights/search?q=Saved', {
      headers: { Cookie: cookie },
    })
    expect(searchHighlightsRes.status).toBe(200)
    expect(((await searchHighlightsRes.json()) as { highlights: { id: string }[] }).highlights).toHaveLength(1)

    const deleteHighlightRes = await app.request(`http://localhost:3000/api/v1/highlights/${createdHighlight.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(deleteHighlightRes.status).toBe(200)
    expect(await db.query.highlights.findFirst({ where: eq(highlights.id, createdHighlight.id) })).toBeUndefined()

    expect(
      (
        await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/recrawl`, {
          method: 'POST',
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/preserve-video`, {
          method: 'POST',
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/summarize`, {
          method: 'POST',
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/bookmarks/${sfBookmark.id}/lists`, {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(200)
  })
})
