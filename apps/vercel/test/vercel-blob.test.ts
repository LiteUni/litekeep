import type { VercelBlobClientLike } from '../src/storage/vercel-blob'
import { BlobNotFoundError } from '@vercel/blob'
import { describe, expect, it, vi } from 'vitest'
import { createVercelBlobBucket } from '../src/storage/vercel-blob'

interface StoredEntry {
  bytes: Uint8Array
  contentType: string
  etag: string
  uploadedAt: Date
}

function createFakeBlobClient() {
  const store = new Map<string, StoredEntry>()
  const putSpy = vi.fn<VercelBlobClientLike['put']>(async (pathname, body, options) => {
    const buffer =
      body instanceof ReadableStream || typeof body === 'string' || body instanceof Blob
        ? new Uint8Array(await new Response(body).arrayBuffer())
        : body instanceof ArrayBuffer
          ? new Uint8Array(body)
          : new Uint8Array(body as Uint8Array)
    const entry: StoredEntry = {
      bytes: new Uint8Array(buffer),
      contentType: options.contentType ?? 'application/octet-stream',
      etag: `"etag-${pathname}"`,
      uploadedAt: new Date('2026-12-20T00:00:00.000Z'),
    }
    store.set(pathname, entry)
    return {
      url: `https://blob.test/${pathname}`,
      downloadUrl: `https://blob.test/${pathname}?download=1`,
      pathname,
      contentType: entry.contentType,
      contentDisposition: `inline; filename="${pathname}"`,
      etag: entry.etag,
    }
  })

  const headSpy = vi.fn<VercelBlobClientLike['head']>(async pathname => {
    const entry = store.get(pathname)
    if (entry === undefined) {
      throw new BlobNotFoundError()
    }
    return {
      url: `https://blob.test/${pathname}`,
      downloadUrl: `https://blob.test/${pathname}?download=1`,
      pathname,
      size: entry.bytes.byteLength,
      contentType: entry.contentType,
      contentDisposition: `inline; filename="${pathname}"`,
      cacheControl: 'public, max-age=3600',
      uploadedAt: entry.uploadedAt,
      etag: entry.etag,
    }
  })

  const getSpy = vi.fn<VercelBlobClientLike['get']>(async pathname => {
    const entry = store.get(pathname)
    if (entry === undefined) {
      return null
    }
    return {
      statusCode: 200 as const,
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes)
          controller.close()
        },
      }),
      headers: new Headers({ 'content-type': entry.contentType }),
      blob: {
        url: `https://blob.test/${pathname}`,
        downloadUrl: `https://blob.test/${pathname}?download=1`,
        pathname,
        contentType: entry.contentType,
        contentDisposition: `inline; filename="${pathname}"`,
        cacheControl: 'public, max-age=3600',
        uploadedAt: entry.uploadedAt,
        size: entry.bytes.byteLength,
        etag: entry.etag,
      },
    }
  })

  const delSpy = vi.fn<VercelBlobClientLike['del']>(async urls => {
    const list = Array.isArray(urls) ? urls : [urls]
    for (const item of list) {
      store.delete(item)
    }
  })

  const listSpy = vi.fn<VercelBlobClientLike['list']>(async options => {
    const prefix = options?.prefix ?? ''
    const blobs = Array.from(store.entries())
      .filter(([key]) => key.startsWith(prefix))
      .map(([pathname, entry]) => ({
        url: `https://blob.test/${pathname}`,
        downloadUrl: `https://blob.test/${pathname}?download=1`,
        pathname,
        size: entry.bytes.byteLength,
        uploadedAt: entry.uploadedAt,
        etag: entry.etag,
      }))
    return { blobs, hasMore: false }
  })

  return {
    store,
    client: { put: putSpy, head: headSpy, get: getSpy, del: delSpy, list: listSpy },
    delSpy,
  }
}

describe('createVercelBlobBucket', () => {
  it('supports put/head/get/range/list/delete with optional metadata sidecars', async () => {
    const { store, client, delSpy } = createFakeBlobClient()
    const bucket = createVercelBlobBucket({ token: 'rw-token', client })

    expect(bucket.providerName).toBe('Vercel Blob')

    await bucket.put('u1/plain.txt', 'hello', { httpMetadata: { contentType: 'text/plain' } })
    expect(store.has('__blob_metadata__/u1/plain.txt.json')).toBe(false)

    await bucket.put('u1/doc.txt', '0123456789', {
      httpMetadata: { contentType: 'text/plain' },
      customMetadata: { fileName: 'doc.txt' },
    })
    expect(store.has('__blob_metadata__/u1/doc.txt.json')).toBe(true)

    expect(await bucket.head('u1/missing.txt')).toBeNull()
    const meta = await bucket.head('u1/doc.txt')
    expect(meta).toMatchObject({
      key: 'u1/doc.txt',
      size: 10,
      httpMetadata: { contentType: 'text/plain' },
      customMetadata: { fileName: 'doc.txt' },
    })

    const full = await bucket.get('u1/doc.txt')
    expect(full).not.toBeNull()
    expect(await (full as { text: () => Promise<string> }).text()).toBe('0123456789')

    const partial = await bucket.get('u1/doc.txt', { range: { offset: 2, length: 4 } })
    expect(partial?.size).toBe(10)
    expect(await (partial as { text: () => Promise<string> }).text()).toBe('2345')

    const suffix = await bucket.get('u1/doc.txt', { range: { suffix: 3 } })
    expect(await (suffix as { text: () => Promise<string> }).text()).toBe('789')

    const listed = await bucket.list({ prefix: '' })
    expect(listed.objects.map(obj => obj.key)).toEqual(['u1/plain.txt', 'u1/doc.txt'])
    expect(listed.truncated).toBe(false)

    await bucket.delete('u1/doc.txt')
    expect(delSpy).toHaveBeenCalledWith(['u1/doc.txt', '__blob_metadata__/u1/doc.txt.json'], {
      token: 'rw-token',
    })
    expect(store.has('u1/doc.txt')).toBe(false)
    expect(store.has('__blob_metadata__/u1/doc.txt.json')).toBe(false)
  })
})
