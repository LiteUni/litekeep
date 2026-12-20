import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { assert, beforeEach, describe, expect, inject, it } from 'vitest'
import { createTestUser, ensureOk, uploadTestAsset } from '../../utils/api'
import { createTestPdfFileWithText } from '../../utils/assets'
import { waitUntil } from '../../utils/general'

describe('inference Worker Tests', () => {
  const port = inject('litekeepPort')

  if (!port) {
    throw new Error('Missing required environment variables')
  }

  let client: ReturnType<typeof createLitekeepClient>
  let apiKey: string

  beforeEach(async () => {
    apiKey = await createTestUser()
    client = createLitekeepClient({
      baseUrl: `http://localhost:${port}/api/v1/`,
      headers: {
        'Content-Type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
    })
  })

  it('auto-tags text bookmarks', async () => {
    ensureOk(
      await client.PATCH('/users/me/settings', {
        body: { autoTaggingEnabled: true },
      }),
    )

    const { data: createdBookmark, error } = await client.POST('/bookmarks', {
      body: {
        type: 'text',
        title: 'Inference text bookmark',
        text: 'LiteKeep should tag this bookmark through the inference worker.',
      },
    })

    if (error !== undefined) {
      throw error
    }

    await waitUntil(async () => {
      const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
        params: {
          path: {
            bookmarkId: createdBookmark.id,
          },
        },
      })

      return bookmark?.taggingStatus === 'success'
    }, 'Text bookmark tagging completes')

    const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    })

    assert(bookmark)
    expect(bookmark.taggingStatus).toBe('success')
    expect(bookmark.tags.map(tag => tag.name)).toEqual(
      expect.arrayContaining(['ai-generated', 'litekeep', 'worker-test']),
    )
  }, 120000)

  it('auto-summarizes text bookmarks', async () => {
    ensureOk(
      await client.PATCH('/users/me/settings', {
        body: { autoSummarizationEnabled: true },
      }),
    )

    const { data: createdBookmark, error } = await client.POST('/bookmarks', {
      body: {
        type: 'text',
        title: 'Inference text bookmark',
        text: 'LiteKeep should summarize this bookmark through the inference worker.',
      },
    })

    if (error !== undefined) {
      throw error
    }

    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        })

        return bookmark?.summarizationStatus === 'success'
      },
      'Text bookmark summarization completes',
      120000,
    )

    const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    })

    assert(bookmark)
    expect(bookmark.summarizationStatus).toBe('success')
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify LiteKeep's inference worker end-to-end.",
    )
  }, 120000)

  it('does not record a summary for a text bookmark with no content', async () => {
    ensureOk(
      await client.PATCH('/users/me/settings', {
        body: { autoSummarizationEnabled: true },
      }),
    )

    const { data: createdBookmark, error } = await client.POST('/bookmarks', {
      body: {
        type: 'text',
        title: 'Blank note',
        text: '   ',
      },
    })

    if (error !== undefined) {
      throw error
    }
    expect(createdBookmark.summarizationStatus).toBe('pending')

    // The job runs and finds nothing to summarize, so it must clear the pending
    // state rather than claim a success it never produced.
    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        })

        return bookmark?.summarizationStatus !== 'pending'
      },
      'Blank text bookmark summarization settles',
      120000,
    )

    const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    })

    assert(bookmark)
    expect(bookmark.summarizationStatus).toBeNull()
    expect(bookmark.summary).toBeNull()
  }, 120000)

  it('auto-summarizes asset bookmarks from their extracted text', async () => {
    ensureOk(
      await client.PATCH('/users/me/settings', {
        body: { autoSummarizationEnabled: true },
      }),
    )

    const upload = await uploadTestAsset(apiKey, port, createTestPdfFileWithText())

    const { data: createdBookmark, error } = await client.POST('/bookmarks', {
      body: {
        type: 'asset',
        assetType: 'pdf',
        assetId: upload.assetId,
        fileName: upload.fileName,
      },
    })

    if (error !== undefined) {
      throw error
    }

    // Asset preprocessing extracts the PDF text first, and only then is a
    // summarization job enqueued.
    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        })

        return bookmark?.summarizationStatus === 'success'
      },
      'Asset bookmark summarization completes',
      120000,
    )

    const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    })

    assert(bookmark)
    expect(bookmark.summarizationStatus).toBe('success')
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify LiteKeep's inference worker end-to-end.",
    )
  }, 120000)

  it('auto-tags and summarizes crawled link bookmarks', async () => {
    ensureOk(
      await client.PATCH('/users/me/settings', {
        body: {
          autoTaggingEnabled: true,
          autoSummarizationEnabled: true,
        },
      }),
    )

    const { data: createdBookmark, error } = await client.POST('/bookmarks', {
      body: {
        type: 'link',
        title: 'Inference link bookmark',
        url: 'http://nginx:80/hello.html',
      },
    })

    if (error !== undefined) {
      throw error
    }

    await waitUntil(
      async () => {
        const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
          params: {
            path: {
              bookmarkId: createdBookmark.id,
            },
          },
        })

        return bookmark?.taggingStatus === 'success' && bookmark?.summarizationStatus === 'success'
      },
      'Link bookmark inference completes',
      120000,
    )

    const { data: bookmark } = await client.GET('/bookmarks/{bookmarkId}', {
      params: {
        path: {
          bookmarkId: createdBookmark.id,
        },
      },
    })

    assert(bookmark)
    expect(bookmark.taggingStatus).toBe('success')
    expect(bookmark.summarizationStatus).toBe('success')
    expect(bookmark.summary).toBe(
      "This page contains a short Hello World test document used to verify LiteKeep's inference worker end-to-end.",
    )
    expect(bookmark.tags.map(tag => tag.name)).toEqual(
      expect.arrayContaining(['ai-generated', 'litekeep', 'worker-test']),
    )
  }, 120000)
})
