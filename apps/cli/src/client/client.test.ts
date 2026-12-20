import { describe, expect, it, vi } from 'vitest'
import {
  createConnection,
  downloadAsset,
  ensureOk,
  extractErrorMessage,
  getAssetUrl,
  importSingleFile,
  paginateCursor,
  readResponseError,
  requireData,
  uploadAsset,
} from './client.ts'

describe('cli client helpers', () => {
  it('builds normalized SDK connection and asset URLs', () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>()
    const conn = createConnection({
      serverAddr: 'https://keep.example.com///',
      apiKey: 'ak2_test_secret',
      fetch: fetchMock,
    })

    expect(conn.serverAddr).toBe('https://keep.example.com')
    expect(getAssetUrl('https://keep.example.com/', 'asset/1')).toBe('https://keep.example.com/api/v1/assets/asset%2F1')
  })

  it('extracts error messages from objects, strings, and responses', async () => {
    expect(extractErrorMessage('boom')).toBe('boom')
    expect(extractErrorMessage({ message: 'bad payload' })).toBe('bad payload')
    expect(extractErrorMessage({ error: 'Unauthorized' })).toBe('Unauthorized')

    const jsonResp = new Response(JSON.stringify({ message: 'Bookmark not found' }), {
      status: 404,
      statusText: 'Not Found',
    })
    expect(await readResponseError(jsonResp)).toBe('HTTP 404 Not Found: Bookmark not found')

    const textResp = new Response('rate limit exceeded', {
      status: 429,
      statusText: 'Too Many Requests',
    })
    expect(await readResponseError(textResp)).toBe('HTTP 429 Too Many Requests: rate limit exceeded')
  })

  it('enforces requireData and ensureOk contracts', () => {
    const okResp = new Response('{}', { status: 200 })
    const errResp = new Response('{}', { status: 403, statusText: 'Forbidden' })

    expect(requireData({ data: { id: '1' }, response: okResp })).toEqual({ id: '1' })
    expect(() => requireData({ error: { message: 'Denied' }, response: errResp })).toThrow('Denied')
    expect(() => ensureOk({ response: new Response(null, { status: 204 }) })).not.toThrow()
    expect(() => ensureOk({ response: errResp })).toThrow('HTTP 403 Forbidden')
  })

  it('uploads, downloads assets, and imports SingleFile archives via /api/v1', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = []
    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const headers = new Headers(init?.headers)
      calls.push({ url, method: init?.method ?? 'GET', auth: headers.get('authorization') })

      if (url.endsWith('/api/v1/assets')) {
        return new Response(
          JSON.stringify({ assetId: 'ast_1', contentType: 'image/png', size: 3, fileName: 'pic.png' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.includes('/api/v1/bookmarks/singlefile')) {
        return new Response(JSON.stringify({ id: 'bm_sf' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('binary', { status: 200 })
    }

    const conn = createConnection({ serverAddr: 'https://keep.example.com', apiKey: 'ak2_k', fetch: fetchMock })
    const uploaded = await uploadAsset(conn, new Uint8Array([1, 2, 3]), 'pic.png', 'image/png')
    expect(uploaded.assetId).toBe('ast_1')

    const dl = await downloadAsset(conn, 'ast_1')
    expect(await dl.text()).toBe('binary')

    const sf = await importSingleFile(conn, {
      fileBytes: new Uint8Array([60, 62]),
      fileName: 'page.html',
      url: 'https://example.org',
      ifExists: 'overwrite',
    })
    expect(sf).toEqual({ id: 'bm_sf' })

    expect(calls).toEqual([
      { url: 'https://keep.example.com/api/v1/assets', method: 'POST', auth: 'Bearer ak2_k' },
      { url: 'https://keep.example.com/api/v1/assets/ast_1', method: 'GET', auth: 'Bearer ak2_k' },
      {
        url: 'https://keep.example.com/api/v1/bookmarks/singlefile?ifexists=overwrite',
        method: 'POST',
        auth: 'Bearer ak2_k',
      },
    ])
  })

  it('paginates single pages and --all cursor loops uniformly', async () => {
    const pages = new Map<string | undefined, { items: number[]; nextCursor: string | null }>([
      [undefined, { items: [1, 2], nextCursor: 'c2' }],
      ['c2', { items: [3], nextCursor: null }],
    ])
    const fetchPage = async (cursor: string | undefined) => pages.get(cursor)!

    const single = await paginateCursor({ all: false, fetchPage })
    expect(single).toEqual({ items: [1, 2], nextCursor: 'c2' })

    const all = await paginateCursor({ all: true, fetchPage })
    expect(all).toEqual({ items: [1, 2, 3], nextCursor: undefined })
  })
})
