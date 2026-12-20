import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { createSignedToken } from '@liteuni/litekeep-shared/signed-tokens'
import { assert, beforeEach, describe, expect, inject, it } from 'vitest'
import { createTestUser, ensureOk, fetchPublicApi, getApiClient, requireData, uploadTestAsset } from '../../utils/api'
import { createTestPdfFile } from '../../utils/assets'
import { waitUntil } from '../../utils/general'

const SINGING_SECRET = 'secret'

describe('public API', () => {
  const port = inject('litekeepPort')

  if (!port) {
    throw new Error('Missing required environment variables')
  }

  let apiKey: string

  async function seedDatabase(currentApiKey: string) {
    const client = getApiClient(currentApiKey, String(port))

    const publicList = requireData(
      await client.POST('/lists', {
        body: {
          name: 'Public List',
          icon: '🚀',
          type: 'manual',
        },
      }),
    )

    ensureOk(
      await client.PATCH('/lists/{listId}', {
        params: { path: { listId: publicList.id } },
        body: { public: true },
      }),
    )

    const createBookmark1 = requireData(
      await client.POST('/bookmarks', {
        body: {
          title: 'Test Bookmark #1',
          url: 'http://nginx:80/hello.html',
          type: BookmarkTypes.LINK,
        },
      }),
    )

    const file = createTestPdfFile()
    const uploadResponse = await uploadTestAsset(currentApiKey, port, file)
    const createBookmark2 = requireData(
      await client.POST('/bookmarks', {
        body: {
          title: 'Test Bookmark #2',
          type: BookmarkTypes.ASSET,
          assetType: 'pdf',
          assetId: uploadResponse.assetId,
        },
      }),
    )

    ensureOk(
      await client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId: publicList.id, bookmarkId: createBookmark1.id } },
      }),
    )
    ensureOk(
      await client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId: publicList.id, bookmarkId: createBookmark2.id } },
      }),
    )

    return { publicList, createBookmark1, createBookmark2 }
  }

  beforeEach(async () => {
    apiKey = await createTestUser()
  })

  it('should get public bookmarks', async () => {
    const { publicList } = await seedDatabase(apiKey)

    const res = await fetchPublicApi<{ bookmarks: unknown[] }>(`/api/public/lists/${publicList.id}/bookmarks`)
    expect(res.ok).toBe(true)
    expect(res.data?.bookmarks.length).toBe(2)
  })

  it('should be able to access the assets of the public bookmarks', async () => {
    const { publicList, createBookmark1, createBookmark2 } = await seedDatabase(apiKey)

    const client = getApiClient(apiKey, String(port))
    await waitUntil(async () => {
      const res = requireData(
        await client.GET('/bookmarks/{bookmarkId}', {
          params: { path: { bookmarkId: createBookmark1.id } },
        }),
      )
      assert(res.content.type === BookmarkTypes.LINK)
      return Boolean(res.content.screenshotAssetId) || Boolean(res.content.imageUrl)
    }, 'Bookmark is crawled and has banner info')

    interface PublicBookmarkItem {
      id: string
      bannerImageUrl: string | null
      content: LitekeepApiSchemas['Bookmark']['content'] & { assetUrl?: string }
    }
    const res = await fetchPublicApi<{ bookmarks: PublicBookmarkItem[] }>(
      `/api/public/lists/${publicList.id}/bookmarks`,
    )
    expect(res.ok).toBe(true)
    assert(res.data)

    const b1Resp = res.data.bookmarks.find(b => b.id === createBookmark1.id)
    expect(b1Resp).toBeDefined()
    const b2Resp = res.data.bookmarks.find(b => b.id === createBookmark2.id)
    expect(b2Resp).toBeDefined()

    assert(b1Resp!.content.type === BookmarkTypes.LINK)
    assert(b2Resp!.content.type === BookmarkTypes.ASSET)

    {
      assert(b1Resp!.bannerImageUrl !== null, 'Link bookmark should have a bannerImageUrl')
      const assetFetch = await fetch(b1Resp!.bannerImageUrl)
      expect(assetFetch.status).toBe(200)
    }

    {
      assert(b2Resp!.content.assetUrl !== undefined, 'Asset bookmark should have an assetUrl')
      const assetFetch = await fetch(b2Resp!.content.assetUrl)
      expect(assetFetch.status).toBe(200)
    }
  })

  it('accessing non public list should fail', async () => {
    const client = getApiClient(apiKey, String(port))
    const nonPublicList = requireData(
      await client.POST('/lists', {
        body: {
          name: 'Non Public List',
          icon: '🚀',
          type: 'manual',
        },
      }),
    )

    const res = await fetchPublicApi(`/api/public/lists/${nonPublicList.id}/bookmarks`)
    expect(res.ok).toBe(false)
    expect(res.status).toBe(404)
    expect(res.errorText).toMatch(/List not found/)
  })

  describe('public asset token validation', () => {
    let userId: string
    let assetId: string

    beforeEach(async () => {
      const client = getApiClient(apiKey, String(port))
      const whoami = requireData(await client.GET('/users/me'))
      userId = whoami.id
      const assetUpload = await uploadTestAsset(apiKey, port, createTestPdfFile('token_test.pdf'))
      assetId = assetUpload.assetId
    })

    it('should succeed with a valid token', async () => {
      const token = createSignedToken(
        {
          assetId,
          userId,
        },
        SINGING_SECRET,
        Date.now() + 60000, // Expires in 60 seconds
      )
      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}?token=${token}`)
      expect(res.status).toBe(200)
      expect((await res.blob()).type).toBe('application/pdf')
    })

    it('should fail without a token', async () => {
      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}`)
      expect(res.status).toBe(400) // Bad Request due to missing token query param
    })

    it('should fail with a malformed token string (e.g., not base64)', async () => {
      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}?token=thisIsNotValidBase64!@#`)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Invalid or expired token' }))
    })

    it('should fail with a token having a structurally invalid inner payload', async () => {
      // Payload that doesn't conform to zAssetSignedTokenSchema (e.g. misspelled key)
      const malformedInnerPayload = {
        asset_id_mispelled: assetId,
        userId,
      }
      const token = createSignedToken(malformedInnerPayload, SINGING_SECRET, Date.now() + 60000)
      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}?token=${token}`)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Invalid or expired token' }))
    })

    it('should fail after token expiry', async () => {
      const token = createSignedToken(
        {
          assetId,
          userId,
        },
        SINGING_SECRET,
        Date.now() + 1000, // Expires in 1 second
      )

      // Wait for more than 1 second to ensure expiry
      await new Promise(resolve => setTimeout(resolve, 2000))

      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}?token=${token}`)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Invalid or expired token' }))
    })

    it('should fail when using a valid token for a different asset', async () => {
      const anotherAssetUpload = await uploadTestAsset(
        apiKey, // Same user
        port,
        createTestPdfFile('other_asset.pdf'),
      )
      const anotherAssetId = anotherAssetUpload.assetId

      // Token is valid for 'anotherAssetId'
      const tokenForAnotherAsset = createSignedToken(
        {
          assetId: anotherAssetId,
          userId,
        },
        SINGING_SECRET,
        Date.now() + 60000,
      )

      // Attempt to use this token to access the original 'assetId'
      const res = await fetch(`http://localhost:${port}/api/public/assets/${assetId}?token=${tokenForAnotherAsset}`)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Invalid or expired token' }))
    })

    it("should fail if token's userId does not own the requested assetId (expect 404)", async () => {
      // User1 (primary, `apiKey`, `userId`) owns `assetId` (from beforeEach)

      // Create User2 - ensure unique email for user creation
      const apiKeyUser2 = await createTestUser()
      const clientUser2 = getApiClient(apiKeyUser2, String(port))
      const whoamiUser2 = requireData(await clientUser2.GET('/users/me'))
      const userIdUser2 = whoamiUser2.id

      // Generate a token where the payload claims assetId is being accessed by userIdUser2,
      // but assetId actually belongs to the original userId.
      const tokenForUser2AttemptingAsset1 = createSignedToken(
        {
          assetId, // assetId belongs to user1 (userId)
          userId: userIdUser2, // token claims user2 is accessing it
        },
        SINGING_SECRET,
        Date.now() + 60000,
      )

      // User2 attempts to access assetId (owned by User1) using a token that has User2's ID in its payload.
      // The API route will use userIdUser2 from the token to query the DB for assetId.
      // Since assetId is not owned by userIdUser2, the DB query will find nothing.
      const res = await fetch(
        `http://localhost:${port}/api/public/assets/${assetId}?token=${tokenForUser2AttemptingAsset1}`,
      )
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Asset not found' }))
    })

    it('should fail for a token referencing a non-existent assetId (expect 404)', async () => {
      const nonExistentAssetId = `nonexistent-asset-${Date.now()}`
      const token = createSignedToken(
        {
          assetId: nonExistentAssetId,
          userId, // Valid userId from the primary user
        },
        SINGING_SECRET,
        Date.now() + 60000,
      )

      const res = await fetch(`http://localhost:${port}/api/public/assets/${nonExistentAssetId}?token=${token}`)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(expect.objectContaining({ error: 'Asset not found' }))
    })
  })
})
