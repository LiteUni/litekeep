import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import { createTestServer, testPngBytes } from '../support/app-harness'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

describe('lists, tags, assets, rss, and public routes', () => {
  it('supports list crud, stats map serialization, merge, smart preview, collaborators, rss, and public sharing', async () => {
    const { app, signUp } = await createTestServer()
    const owner = await signUp({ name: 'List Owner', email: 'owner@example.com', password: 'password123' })
    const collaborator = await signUp({
      name: 'List Editor',
      email: 'editor@example.com',
      password: 'password123',
    })

    const ownerJson = { 'Content-Type': 'application/json', Cookie: owner.cookie }
    const collabHeaders = { Cookie: collaborator.cookie }

    const createBookmarkRes = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: ownerJson,
      body: JSON.stringify({ type: 'link', url: 'https://example.com/list-item', title: 'List Item' }),
    })
    const bookmark = (await createBookmarkRes.json()) as { id: string }

    const list1Res = await app.request('http://localhost:3000/api/v1/lists', {
      method: 'POST',
      headers: ownerJson,
      body: JSON.stringify({ name: 'Primary', icon: '📚', description: 'Main list' }),
    })
    expect(list1Res.status).toBe(201)
    const list1 = (await list1Res.json()) as { id: string }

    const list2Res = await app.request('http://localhost:3000/api/v1/lists', {
      method: 'POST',
      headers: ownerJson,
      body: JSON.stringify({ name: 'Secondary', icon: '🗂️' }),
    })
    const list2 = (await list2Res.json()) as { id: string }

    const addBmRes = await app.request(`http://localhost:3000/api/v1/lists/${list2.id}/bookmarks/${bookmark.id}`, {
      method: 'PUT',
      headers: { Cookie: owner.cookie },
    })
    expect(addBmRes.status).toBe(204)

    const statsRes = await app.request('http://localhost:3000/api/v1/lists/stats', {
      headers: { Cookie: owner.cookie },
    })
    expect(statsRes.status).toBe(200)
    expect(await statsRes.json()).toEqual({ stats: { [list1.id]: 0, [list2.id]: 1 } })

    const previewRes = await app.request(
      `http://localhost:3000/api/v1/lists/preview-smart-query?query=${encodeURIComponent('is:fav')}`,
      { headers: { Cookie: owner.cookie } },
    )
    expect(previewRes.status).toBe(200)

    const mergeRes = await app.request('http://localhost:3000/api/v1/lists/merge', {
      method: 'POST',
      headers: ownerJson,
      body: JSON.stringify({
        sourceId: list2.id,
        targetId: list1.id,
        deleteSourceAfterMerge: true,
      }),
    })
    expect(mergeRes.status).toBe(204)

    const listBookmarksRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}/bookmarks`, {
      headers: { Cookie: owner.cookie },
    })
    expect(listBookmarksRes.status).toBe(200)
    expect(((await listBookmarksRes.json()) as { bookmarks: { id: string }[] }).bookmarks).toHaveLength(1)

    const inviteRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}/collaborators`, {
      method: 'POST',
      headers: ownerJson,
      body: JSON.stringify({ email: 'editor@example.com', role: 'viewer' }),
    })
    expect(inviteRes.status).toBe(201)
    const { invitationId } = (await inviteRes.json()) as { invitationId: string }

    const pendingRes = await app.request('http://localhost:3000/api/v1/lists/invitations', {
      headers: collabHeaders,
    })
    expect(pendingRes.status).toBe(200)
    expect(((await pendingRes.json()) as { invitations: { id: string }[] }).invitations).toHaveLength(1)

    const acceptRes = await app.request(`http://localhost:3000/api/v1/lists/invitations/${invitationId}/accept`, {
      method: 'POST',
      headers: collabHeaders,
    })
    expect(acceptRes.status).toBe(204)

    const roleUpdateRes = await app.request(
      `http://localhost:3000/api/v1/lists/${list1.id}/collaborators/${collaborator.body.user!.id}`,
      {
        method: 'PATCH',
        headers: ownerJson,
        body: JSON.stringify({ role: 'editor' }),
      },
    )
    expect(roleUpdateRes.status).toBe(204)

    const leaveRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}/leave`, {
      method: 'POST',
      headers: collabHeaders,
    })
    expect(leaveRes.status).toBe(204)

    const makePublicRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}`, {
      method: 'PATCH',
      headers: ownerJson,
      body: JSON.stringify({ public: true }),
    })
    expect(makePublicRes.status).toBe(200)

    const publicMetaRes = await app.request(`http://localhost:3000/api/public/lists/${list1.id}`)
    expect(publicMetaRes.status).toBe(200)

    const publicBookmarksRes = await app.request(`http://localhost:3000/api/public/lists/${list1.id}/bookmarks`)
    expect(publicBookmarksRes.status).toBe(200)
    expect(((await publicBookmarksRes.json()) as { bookmarks: unknown[] }).bookmarks).toHaveLength(1)

    const rssTokenRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}/rss-token`, {
      method: 'POST',
      headers: { Cookie: owner.cookie },
    })
    expect(rssTokenRes.status).toBe(200)
    const { token: rssToken } = (await rssTokenRes.json()) as { token: string }

    const rssFeedRes = await app.request(`http://localhost:3000/api/v1/rss/lists/${list1.id}?token=${rssToken}`)
    expect(rssFeedRes.status).toBe(200)
    expect(rssFeedRes.headers.get('Content-Type')).toBe('application/rss+xml')
    expect(await rssFeedRes.text()).toContain('List Item')

    const clearRssRes = await app.request(`http://localhost:3000/api/v1/lists/${list1.id}/rss-token`, {
      method: 'DELETE',
      headers: { Cookie: owner.cookie },
    })
    expect(clearRssRes.status).toBe(204)
  })

  it('supports tag pagination, merge, unused cleanup, and asset upload/streaming/signed public urls', async () => {
    const { app, signUp } = await createTestServer()
    const { cookie } = await signUp({ name: 'Assets User', email: 'assets@example.com', password: 'password123' })
    const jsonHeaders = { 'Content-Type': 'application/json', Cookie: cookie }

    const t1 = (await (
      await app.request('http://localhost:3000/api/v1/tags', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: 'alpha' }),
      })
    ).json()) as { id: string }
    const t2 = (await (
      await app.request('http://localhost:3000/api/v1/tags', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: 'beta' }),
      })
    ).json()) as { id: string }

    const listTags1 = await app.request('http://localhost:3000/api/v1/tags?limit=1', {
      headers: { Cookie: cookie },
    })
    expect(listTags1.status).toBe(200)
    const tagsPage1 = (await listTags1.json()) as { tags: { id: string }[]; nextCursor: string | null }
    expect(tagsPage1.tags).toHaveLength(1)
    expect(tagsPage1.nextCursor).not.toBeNull()

    const mergeRes = await app.request('http://localhost:3000/api/v1/tags/merge', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ intoTagId: t1.id, fromTagIds: [t2.id] }),
    })
    expect(mergeRes.status).toBe(200)
    expect(await mergeRes.json()).toEqual({ mergedIntoTagId: t1.id, deletedTags: [t2.id] })

    const unusedRes = await app.request('http://localhost:3000/api/v1/tags/unused', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(unusedRes.status).toBe(200)
    expect(await unusedRes.json()).toEqual({ deletedTags: 1 })

    const form = new FormData()
    form.append('file', new File([testPngBytes], 'test.png', { type: 'image/png' }))
    const uploadRes = await app.request('http://localhost:3000/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: form,
    })
    expect(uploadRes.status).toBe(201)
    const { assetId } = (await uploadRes.json()) as { assetId: string }

    const secondForm = new FormData()
    secondForm.append('file', new File([testPngBytes], 'test-2.png', { type: 'image/png' }))
    const uploadRes2 = await app.request('http://localhost:3000/api/v1/assets', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: secondForm,
    })
    expect(uploadRes2.status).toBe(201)
    const { assetId: secondAssetId } = (await uploadRes2.json()) as { assetId: string }

    const listAssetsRes = await app.request('http://localhost:3000/api/v1/assets?limit=1', {
      headers: { Cookie: cookie },
    })
    expect(listAssetsRes.status).toBe(200)
    const listAssetsBody = (await listAssetsRes.json()) as { assets: { id: string }[]; nextCursor: string | null }
    expect(listAssetsBody.assets).toHaveLength(1)
    expect(typeof listAssetsBody.nextCursor).toBe('string')

    const listAssetsPage2 = await app.request(
      `http://localhost:3000/api/v1/assets?limit=1&cursor=${encodeURIComponent(listAssetsBody.nextCursor!)}`,
      { headers: { Cookie: cookie } },
    )
    expect(listAssetsPage2.status).toBe(200)
    const listAssetsPage2Body = (await listAssetsPage2.json()) as {
      assets: { id: string }[]
      nextCursor: string | null
    }
    expect(listAssetsPage2Body.assets).toHaveLength(1)
    expect(listAssetsPage2Body.nextCursor).toBeNull()

    expect(
      (
        await app.request(`http://localhost:3000/api/v1/assets/${secondAssetId}`, {
          method: 'DELETE',
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(204)

    const v1Asset = await app.request(`http://localhost:3000/api/v1/assets/${assetId}`, {
      headers: { Cookie: cookie },
    })
    expect(v1Asset.status).toBe(200)
    expect(v1Asset.headers.get('Content-type')).toBe('image/png')
    expect(v1Asset.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(Buffer.from(await v1Asset.arrayBuffer())).toEqual(testPngBytes)

    const compatRange = await app.request(`http://localhost:3000/api/assets/${assetId}`, {
      headers: { Cookie: cookie, Range: 'bytes=0-3' },
    })
    expect(compatRange.status).toBe(206)
    expect(compatRange.headers.get('Content-Range')).toBe(`bytes 0-3/${testPngBytes.length}`)
    expect(Buffer.from(await compatRange.arrayBuffer())).toEqual(testPngBytes.subarray(0, 4))

    const signedRes = await app.request(`http://localhost:3000/api/v1/assets/${assetId}/signed-url`, {
      headers: { Cookie: cookie },
    })
    expect(signedRes.status).toBe(200)
    const { signedUrl } = (await signedRes.json()) as { signedUrl: string }
    const signedPath = new URL(signedUrl).pathname + new URL(signedUrl).search

    const publicAssetRes = await app.request(`http://localhost:3000${signedPath}`)
    expect(publicAssetRes.status).toBe(200)
    expect(Buffer.from(await publicAssetRes.arrayBuffer())).toEqual(testPngBytes)

    const badTokenRes = await app.request(`http://localhost:3000/api/public/assets/${assetId}?token=bad-token`)
    expect(badTokenRes.status).toBe(403)

    const deleteAssetRes = await app.request(`http://localhost:3000/api/v1/assets/${assetId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(deleteAssetRes.status).toBe(204)
  })
})
