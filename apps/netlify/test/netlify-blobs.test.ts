import type { NetlifyBlobStoreLike } from '../src/storage/netlify-blobs'
import { describe, expect, it, vi } from 'vitest'
import { createNetlifyBlobsBucket } from '../src/storage/netlify-blobs'

interface StoredBlob {
  data: Uint8Array
  etag: string
  metadata: Record<string, unknown>
}

function createFakeNetlifyStore() {
  const entries = new Map<string, StoredBlob>()

  const getMetadata = vi.fn<NetlifyBlobStoreLike['getMetadata']>(async key => {
    const entry = entries.get(key)
    return entry !== undefined ? { etag: entry.etag, metadata: entry.metadata } : null
  })

  const getWithMetadataSpy = vi.fn(async (key: string, options: { type: 'arrayBuffer' | 'stream' }) => {
    const entry = entries.get(key)
    if (entry === undefined) {
      return null
    }
    if (options.type === 'arrayBuffer') {
      const copy = entry.data.slice()
      return { data: copy.buffer, etag: entry.etag, metadata: entry.metadata }
    }
    return {
      data: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.data.slice())
          controller.close()
        },
      }),
      etag: entry.etag,
      metadata: entry.metadata,
    }
  })

  const set = vi.fn<NetlifyBlobStoreLike['set']>(async (key, data, options) => {
    const etag = `etag-${key}`
    entries.set(key, {
      data: new Uint8Array(data),
      etag,
      metadata: options?.metadata ?? {},
    })
    return { etag, modified: true }
  })

  const del = vi.fn<NetlifyBlobStoreLike['delete']>(async key => {
    entries.delete(key)
  })

  const list = vi.fn<NetlifyBlobStoreLike['list']>(async options => {
    const prefix = options?.prefix ?? ''
    const blobs = Array.from(entries.entries())
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entry]) => ({ key, etag: entry.etag }))
    return { blobs }
  })

  const store: NetlifyBlobStoreLike = {
    getMetadata,
    getWithMetadata: getWithMetadataSpy as NetlifyBlobStoreLike['getWithMetadata'],
    set,
    delete: del,
    list,
  }

  return { entries, store, getWithMetadataSpy }
}

describe('createNetlifyBlobsBucket', () => {
  it('supports put, zero-body head, full/range get, paginated list with metadata, and delete', async () => {
    const { entries, store, getWithMetadataSpy } = createFakeNetlifyStore()
    const bucket = createNetlifyBlobsBucket({ store })

    expect(bucket.providerName).toBe('Netlify Blobs')

    await bucket.put('u1/a.txt', '0123456789', {
      httpMetadata: { contentType: 'text/plain' },
      customMetadata: { fileName: 'a.txt' },
    })
    await bucket.put('u1/b.txt', 'hello')

    expect(await bucket.head('u1/missing.txt')).toBeNull()
    const head = await bucket.head('u1/a.txt')
    expect(head).toMatchObject({
      key: 'u1/a.txt',
      size: 10,
      etag: 'etag-u1/a.txt',
      httpMetadata: { contentType: 'text/plain' },
      customMetadata: { fileName: 'a.txt' },
    })
    expect(getWithMetadataSpy).not.toHaveBeenCalled()

    const full = await bucket.get('u1/a.txt')
    expect(await (full as { text: () => Promise<string> }).text()).toBe('0123456789')

    const partial = await bucket.get('u1/a.txt', { range: { offset: 3, length: 4 } })
    expect(partial?.size).toBe(10)
    expect(await (partial as { text: () => Promise<string> }).text()).toBe('3456')

    const suffix = await bucket.get('u1/a.txt', { range: { suffix: 2 } })
    expect(await (suffix as { text: () => Promise<string> }).text()).toBe('89')

    const page1 = await bucket.list({ prefix: 'u1/', limit: 1 })
    expect(page1.truncated).toBe(true)
    expect(page1.cursor).toBe('1')
    expect(page1.objects[0]).toMatchObject({
      key: 'u1/a.txt',
      size: 10,
      httpMetadata: { contentType: 'text/plain' },
      customMetadata: { fileName: 'a.txt' },
    })

    const page2 = await bucket.list({ prefix: 'u1/', limit: 1, cursor: page1.cursor })
    expect(page2.truncated).toBe(false)
    expect(page2.objects.map(obj => obj.key)).toEqual(['u1/b.txt'])

    await bucket.delete(['u1/a.txt', 'u1/b.txt'])
    expect(entries.size).toBe(0)
  })
})
