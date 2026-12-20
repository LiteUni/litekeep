import type { LitekeepEnv, R2BucketBinding, R2ObjectBodyBinding } from '@liteuni/litekeep-shared/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createS3Bucket, listAllAssets, resolveAssetsBucket } from '../../src/storage/index'

const emptyPayloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const textDecoder = new TextDecoder()

const baseConfig = {
  endpoint: 'https://s3.example.com',
  bucket: 'my-bucket',
  region: 'us-east-1',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret-key',
  forcePathStyle: true,
}

function createFetchMock(responder: (url: string, init: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => responder(String(input), init ?? {}))
}

function readHeaders(init: RequestInit): Headers {
  return new Headers(init.headers)
}

function readBodyText(body: BodyInit | null | undefined): string {
  return body instanceof Uint8Array ? textDecoder.decode(body) : ''
}

function expectObjectBody(obj: unknown): R2ObjectBodyBinding {
  if (obj === null || typeof obj !== 'object' || !('text' in obj) || typeof obj.text !== 'function') {
    throw new Error('Expected R2ObjectBodyBinding')
  }
  return obj as R2ObjectBodyBinding
}

afterEach(() => {
  vi.useRealTimers()
})

describe('createS3Bucket', () => {
  it('signs GET requests with RFC 3986 path encoding, session token, and exact SigV4 signature', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T03:36:00.000Z'))

    const fetchImpl = createFetchMock(() => new Response('ok', { status: 200 }))
    const bucket = createS3Bucket({ ...baseConfig, sessionToken: 'tok123', fetchImpl })

    const obj = expectObjectBody(await bucket.get("folder/hello world!'()*.txt"))
    expect(await obj.text()).toBe('ok')

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://s3.example.com/my-bucket/folder/hello%20world%21%27%28%29%2A.txt')
    const headers = readHeaders(init ?? {})
    expect(new URL(String(url)).host).toBe('s3.example.com')
    expect(headers.get('x-amz-date')).toBe('20261220T033600Z')
    expect(headers.get('x-amz-content-sha256')).toBe(emptyPayloadHash)
    expect(headers.get('x-amz-security-token')).toBe('tok123')
    expect(headers.get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261220/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=619257bba938c16e509fccdd48b4cae5223c5ea0a449ca07bc39f36b6e367ee4',
    )
  })

  it('builds virtual-hosted URLs with optional base path', async () => {
    const fetchImpl = createFetchMock(() => new Response(null, { status: 204 }))
    const bucket = createS3Bucket({
      ...baseConfig,
      endpoint: 'https://s3.example.com/api/',
      forcePathStyle: false,
      fetchImpl,
    })

    await bucket.delete('u1/file name.png')
    const [deleteUrl] = fetchImpl.mock.calls[0]
    expect(deleteUrl).toBe('https://my-bucket.s3.example.com/api/u1/file%20name.png')
    expect(new URL(String(deleteUrl)).host).toBe('my-bucket.s3.example.com')

    fetchImpl.mockImplementationOnce(
      async () => new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'),
    )
    await bucket.list()
    expect(fetchImpl.mock.calls[1][0]).toBe('https://my-bucket.s3.example.com/api?list-type=2')

    const rootFetch = createFetchMock(
      () => new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>'),
    )
    const rootBucket = createS3Bucket({ ...baseConfig, forcePathStyle: false, fetchImpl: rootFetch })
    await rootBucket.list()
    expect(rootFetch.mock.calls[0][0]).toBe('https://my-bucket.s3.example.com/?list-type=2')
  })

  it('round-trips CJK fileName metadata and falls back on malformed percent escapes', async () => {
    const fetchImpl = createFetchMock((_url, init) => {
      if (init.method === 'PUT') {
        return new Response(null, { status: 200, headers: { etag: '"etag-1"' } })
      }
      const responseHeaders = new Headers({
        'content-type': 'application/pdf',
        'content-disposition': 'inline',
        'cache-control': 'max-age=60',
        'content-length': '12',
        etag: '"etag-1"',
        'last-modified': 'Sun, 20 Dec 2026 03:36:00 GMT',
        'x-amz-meta-filename': encodeURIComponent('中文 报告.pdf'),
        'x-amz-meta-custom': '100%raw',
      })
      return new Response(init.method === 'HEAD' ? null : 'hello world!', { status: 200, headers: responseHeaders })
    })
    const bucket = createS3Bucket({ ...baseConfig, fetchImpl })

    await bucket.put('u1/doc', 'hello world!', {
      httpMetadata: {
        contentType: 'application/pdf',
        contentDisposition: 'inline',
        cacheControl: 'max-age=60',
      },
      customMetadata: {
        fileName: '中文 报告.pdf',
      },
    })
    const putHeaders = readHeaders(fetchImpl.mock.calls[0][1] ?? {})
    expect(putHeaders.get('content-type')).toBe('application/pdf')
    expect(putHeaders.get('content-disposition')).toBe('inline')
    expect(putHeaders.get('cache-control')).toBe('max-age=60')
    expect(putHeaders.get('x-amz-meta-filename')).toBe(encodeURIComponent('中文 报告.pdf'))

    const headObj = await bucket.head('u1/doc')
    expect(headObj).toEqual({
      key: 'u1/doc',
      size: 12,
      etag: '"etag-1"',
      uploaded: new Date('2026-12-20T03:36:00.000Z'),
      httpMetadata: {
        contentType: 'application/pdf',
        contentDisposition: 'inline',
        cacheControl: 'max-age=60',
      },
      customMetadata: {
        fileName: '中文 报告.pdf',
        custom: '100%raw',
      },
    })

    const getObj = await bucket.get('u1/doc')
    expect(getObj?.customMetadata).toEqual({
      fileName: '中文 报告.pdf',
      custom: '100%raw',
    })
  })

  it('uses UNSIGNED-PAYLOAD for ReadableStream and Blob uploads and hashes subarray slices', async () => {
    const fetchImpl = createFetchMock(() => new Response(null, { status: 200 }))
    const bucket = createS3Bucket({ ...baseConfig, fetchImpl })

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('streamed'))
        controller.close()
      },
    })
    await bucket.put('u1/stream', stream, {
      httpMetadata: new Headers({ 'content-type': 'application/octet-stream' }),
    })
    expect(readHeaders(fetchImpl.mock.calls[0][1] ?? {}).get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD')
    expect(fetchImpl.mock.calls[0][1]?.body).toBe(stream)

    const blob = new Blob(['blob-data'], { type: 'text/plain' })
    const blobResult = await bucket.put('u1/blob', blob)
    expect(blobResult?.size).toBe(blob.size)
    expect(readHeaders(fetchImpl.mock.calls[1][1] ?? {}).get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD')

    const padded = new TextEncoder().encode('xxabcxx')
    const slice = padded.subarray(2, 5)
    await bucket.put('u1/slice', slice)
    expect(readHeaders(fetchImpl.mock.calls[2][1] ?? {}).get('x-amz-content-sha256')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })

  it('handles range GET requests, 206 Content-Range total sizes, and 404/error responses', async () => {
    const fetchImpl = createFetchMock(() => {
      return new Response('world', {
        status: 206,
        headers: {
          'content-length': '5',
          'content-range': 'bytes 6-10/25',
          etag: '"r1"',
        },
      })
    })
    const bucket = createS3Bucket({ ...baseConfig, fetchImpl })

    const ranged = expectObjectBody(await bucket.get('u1/text', { range: { offset: 6, length: 5 } }))
    expect(readHeaders(fetchImpl.mock.calls[0][1] ?? {}).get('range')).toBe('bytes=6-10')
    expect(ranged.size).toBe(25)
    expect(await ranged.text()).toBe('world')

    await bucket.get('u1/text', { range: { suffix: 4 } })
    expect(readHeaders(fetchImpl.mock.calls[1][1] ?? {}).get('range')).toBe('bytes=-4')

    await bucket.get('u1/text', { range: { offset: 3 } })
    expect(readHeaders(fetchImpl.mock.calls[2][1] ?? {}).get('range')).toBe('bytes=3-')

    await bucket.get('u1/text', { range: new Headers({ range: 'bytes=0-1' }) })
    expect(readHeaders(fetchImpl.mock.calls[3][1] ?? {}).get('range')).toBe('bytes=0-1')

    fetchImpl.mockImplementationOnce(
      async () => new Response('partial', { status: 206, headers: { 'content-length': '7' } }),
    )
    expect((await bucket.get('u1/text'))?.size).toBe(7)

    fetchImpl.mockImplementationOnce(async () => new Response(null, { status: 404 }))
    expect(await bucket.get('u1/missing')).toBeNull()

    fetchImpl.mockImplementationOnce(async () => new Response(null, { status: 404 }))
    expect(await bucket.head('u1/missing')).toBeNull()

    fetchImpl.mockImplementationOnce(async () => new Response('boom', { status: 500 }))
    await expect(bucket.head('u1/fail')).rejects.toThrow('S3 HEAD failed for u1/fail (500): boom')
  })

  it('handles single, empty, batched XML DeleteObjects with Content-MD5, chunking, and XML errors', async () => {
    const fetchImpl = createFetchMock(() => new Response(null, { status: 404 }))
    const bucket = createS3Bucket({ ...baseConfig, fetchImpl })

    await bucket.delete([])
    expect(fetchImpl).toHaveBeenCalledTimes(0)

    await bucket.delete('u1/one')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0][1]?.method).toBe('DELETE')

    await bucket.delete(['u1/only'])
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[1][1]?.method).toBe('DELETE')

    fetchImpl.mockImplementation(async () => new Response('<DeleteResult></DeleteResult>', { status: 200 }))
    await bucket.delete(['a&b<1>', 'c/d"\''])
    const [batchUrl, batchInit] = fetchImpl.mock.calls[2]
    expect(batchUrl).toBe('https://s3.example.com/my-bucket?delete=')
    expect(batchInit?.method).toBe('POST')
    expect(readBodyText(batchInit?.body)).toBe(
      '<Delete><Quiet>true</Quiet><Object><Key>a&amp;b&lt;1&gt;</Key></Object><Object><Key>c/d&quot;&apos;</Key></Object></Delete>',
    )
    expect(readHeaders(batchInit ?? {}).get('content-md5')).toBe('IaqCLhnNZ+lST+6SkPTx4g==')

    const manyKeys = Array.from({ length: 1001 }, (_, i) => `k/${i}`)
    await bucket.delete(manyKeys)
    expect(fetchImpl).toHaveBeenCalledTimes(5)
    expect(readBodyText(fetchImpl.mock.calls[3][1]?.body)).toContain('<Key>k/999</Key>')
    expect(readBodyText(fetchImpl.mock.calls[3][1]?.body)).not.toContain('<Key>k/1000</Key>')
    expect(readBodyText(fetchImpl.mock.calls[4][1]?.body)).toBe(
      '<Delete><Quiet>true</Quiet><Object><Key>k/1000</Key></Object></Delete>',
    )

    fetchImpl.mockImplementationOnce(
      async () =>
        new Response(
          '<DeleteResult><Error><Key>a&amp;1</Key><Code>AccessDenied</Code><Message>Denied</Message></Error></DeleteResult>',
          { status: 200 },
        ),
    )
    await expect(bucket.delete(['a&1', 'b'])).rejects.toThrow('S3 batch delete failed: a&1: AccessDenied (Denied)')
  })

  it('signs sorted ListObjectsV2 query params and parses pagination and XML entities', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T03:36:00.000Z'))

    const fetchImpl = createFetchMock(
      () =>
        new Response(
          [
            '<ListBucketResult>',
            '<IsTruncated>true</IsTruncated>',
            '<NextContinuationToken>tok&amp;2</NextContinuationToken>',
            '<Contents>',
            '<Key>folder/a&amp;b &lt;1&gt; &amp;lt;literal&amp;gt; &quot;q&quot; &apos;s&apos;</Key>',
            '<Size>42</Size>',
            '<ETag>&quot;e1&quot;</ETag>',
            '<LastModified>2026-12-20T03:36:00.000Z</LastModified>',
            '</Contents>',
            '</ListBucketResult>',
          ].join(''),
          { status: 200 },
        ),
    )
    const bucket = createS3Bucket({ ...baseConfig, fetchImpl })

    const listed = await bucket.list({ prefix: 'folder/a b/', limit: 5, cursor: 'next+tok=' })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe(
      'https://s3.example.com/my-bucket?continuation-token=next%2Btok%3D&list-type=2&max-keys=5&prefix=folder%2Fa%20b%2F',
    )
    expect(readHeaders(init ?? {}).get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261220/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=7698d1ced6bc9d91cfcb949de8bef49fb75900c44600e06ca483b7f38b45a107',
    )
    expect(listed).toEqual({
      objects: [
        {
          key: 'folder/a&b <1> &lt;literal&gt; "q" \'s\'',
          size: 42,
          etag: '"e1"',
          uploaded: new Date('2026-12-20T03:36:00.000Z'),
        },
      ],
      truncated: true,
      cursor: 'tok&2',
    })
  })
})

describe('resolveAssetsBucket and listAllAssets', () => {
  it('throws when no asset storage is configured', () => {
    const env = {} as LitekeepEnv
    expect(() => resolveAssetsBucket(env)).toThrow('Asset storage is not configured: set S3_* or bind ASSETS_BUCKET')
  })

  it('fetches HEAD metadata in listAllAssets for S3 objects unless includeMetadata is false', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method === 'GET' && url.includes('list-type=2')) {
        return new Response(
          [
            '<ListBucketResult>',
            '<IsTruncated>false</IsTruncated>',
            '<Contents><Key>u1/a1</Key><Size>10</Size><ETag>"e1"</ETag><LastModified>2026-12-20T03:36:00.000Z</LastModified></Contents>',
            '<Contents><Key>u1/gone</Key><Size>5</Size><ETag>"e2"</ETag><LastModified>2026-12-20T03:36:00.000Z</LastModified></Contents>',
            '<Contents><Key>invalid-key</Key><Size>1</Size><ETag>"e3"</ETag><LastModified>2026-12-20T03:36:00.000Z</LastModified></Contents>',
            '</ListBucketResult>',
          ].join(''),
          { status: 200 },
        )
      }
      if (init?.method === 'HEAD' && url.endsWith('/u1/a1')) {
        return new Response(null, {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'x-amz-meta-filename': encodeURIComponent('图片.png'),
          },
        })
      }
      if (init?.method === 'HEAD' && url.endsWith('/u1/gone')) {
        return new Response(null, { status: 404 })
      }
      return new Response('unexpected', { status: 500 })
    })

    try {
      const fallbackList = vi.fn()
      const fallbackBucket: R2BucketBinding = {
        head: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        list: fallbackList,
      }
      const env = {
        ASSETS_BUCKET: fallbackBucket,
        S3_ENDPOINT: baseConfig.endpoint,
        S3_BUCKET: baseConfig.bucket,
        S3_REGION: baseConfig.region,
        S3_ACCESS_KEY_ID: baseConfig.accessKeyId,
        S3_SECRET_ACCESS_KEY: baseConfig.secretAccessKey,
      } as LitekeepEnv

      const withMeta = []
      for await (const item of listAllAssets(env)) {
        withMeta.push(item)
      }
      expect(withMeta).toEqual([
        {
          userId: 'u1',
          assetId: 'a1',
          contentType: 'image/png',
          fileName: '图片.png',
          size: 10,
        },
      ])
      expect(fallbackList).not.toHaveBeenCalled()
      expect(fetchSpy).toHaveBeenCalledTimes(3)

      fetchSpy.mockClear()
      const withoutMeta = []
      for await (const item of listAllAssets(env, { includeMetadata: false })) {
        withoutMeta.push(item)
      }
      expect(withoutMeta).toEqual([
        { userId: 'u1', assetId: 'a1', contentType: 'application/octet-stream', fileName: null, size: 10 },
        { userId: 'u1', assetId: 'gone', contentType: 'application/octet-stream', fileName: null, size: 5 },
      ])
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
    }
  })
})
