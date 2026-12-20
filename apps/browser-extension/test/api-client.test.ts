import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import { getBookmarkRefreshInterval } from '@liteuni/litekeep-shared/utils/bookmark-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createLitekeepClient } from '@/api/client'

describe('litekeep REST client', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('sends Bearer auth and custom headers and normalizes bookmark timestamps', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T00:00:10.000Z'))

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'bm_123',
          createdAt: '2026-12-20T00:00:00.000Z',
          modifiedAt: null,
          title: 'Example',
          archived: false,
          favourited: false,
          taggingStatus: 'pending',
          summarizationStatus: null,
          note: null,
          summary: null,
          source: 'extension',
          userId: 'user_1',
          tags: [],
          assets: [],
          alreadyExists: false,
          content: {
            type: 'link',
            url: 'https://example.com',
            crawledAt: '2026-12-20T00:00:05.000Z',
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const client = createLitekeepClient({
      address: 'https://litekeep.example.com/',
      apiKey: 'ak1_token',
      customHeaders: { 'CF-Access': 'secret' },
    })

    const saved = await client.createBookmark({
      type: BookmarkTypes.LINK,
      url: 'https://example.com',
      source: 'extension',
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [requestArg] = fetchSpy.mock.calls[0]
    expect(requestArg).toBeInstanceOf(Request)
    const req = requestArg as Request
    expect(req.url).toBe('https://litekeep.example.com/api/v1/bookmarks')
    expect(req.headers.get('Authorization')).toBe('Bearer ak1_token')
    expect(req.headers.get('CF-Access')).toBe('secret')
    expect(saved.createdAt).toBeInstanceOf(Date)
    expect(saved.content.type === 'link' ? saved.content.crawledAt : null).toBeInstanceOf(Date)
    expect(getBookmarkRefreshInterval(saved)).toBe(1000)
  })

  it('uploads SingleFile HTML snapshots via multipart form data', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'bm_sf',
          createdAt: '2026-12-20T00:00:00.000Z',
          modifiedAt: null,
          title: 'Snapshot',
          archived: false,
          favourited: false,
          taggingStatus: 'success',
          summarizationStatus: null,
          note: null,
          summary: null,
          source: 'singlefile',
          userId: 'user_1',
          tags: [],
          assets: [],
          content: { type: 'link', url: 'https://example.com/page', crawledAt: null },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const client = createLitekeepClient({ address: 'https://litekeep.example.com', apiKey: 'ak1_token' })
    const res = await client.uploadSingleFileBookmark(
      'https://example.com/page',
      '<html><body>hi</body></html>',
      'overwrite',
    )

    expect(res.id).toBe('bm_sf')
    const [requestUrl, init] = fetchSpy.mock.calls[0]
    expect(requestUrl).toBe('https://litekeep.example.com/api/v1/bookmarks/singlefile?ifexists=overwrite')
    expect(init?.body).toBeInstanceOf(FormData)
    const body = init?.body as FormData
    expect(body.get('url')).toBe('https://example.com/page')
    expect(body.get('file')).toBeInstanceOf(Blob)
  })

  it('surfaces structured JSON and plain-text HTTP errors as ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: 'Bad API key' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const client = createLitekeepClient({ address: 'https://litekeep.example.com', apiKey: 'bad' })
    await expect(client.getMe()).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'Bad API key',
      code: 'UNAUTHORIZED',
    })

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Read-only mode', { status: 403 }))
    await expect(client.deleteBookmark('bm_1')).rejects.toEqual(new ApiError(403, 'Read-only mode'))
  })
})
