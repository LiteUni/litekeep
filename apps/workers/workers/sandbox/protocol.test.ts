import type { MultipartPart } from '@remix-run/multipart-parser'
import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  decodeRequest,
  encodeRequest,
  jsonPart,
  MultipartWriter,
  readJsonPart,
  readParts,
  zArchivePageRequestSchema,
  zProcessAssetRequestSchema,
} from './protocol'

function responseOf(writer: MultipartWriter, body: ReadableStream) {
  return new Response(body, {
    headers: { 'Content-Type': writer.contentType },
  })
}

function chunked(buf: Buffer, size: number) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < buf.byteLength; i += size) {
        controller.enqueue(buf.subarray(i, i + size))
      }
      controller.close()
    },
  })
}

async function readAll(response: Response) {
  const parts: MultipartPart[] = []
  for await (const part of readParts(response)) {
    parts.push(part)
  }
  return parts
}

const html = '<html><body>héllo</body></html>'
const screenshot = Buffer.from('ffd8000d0a2dff', 'hex')
const parsed = {
  metadata: { title: 'Example' },
  readableContent: { content: '<p>héllo</p>' },
  readerViewAssessment: null,
}

const writer = new MultipartWriter()
const body = writer.body([
  jsonPart('page', { statusCode: 200, url: 'https://example.com/' }),
  { name: 'html', contentType: 'text/html', data: html },
  { name: 'screenshot', contentType: 'image/jpeg', data: screenshot },
  jsonPart('capturesEnd', {}),
  jsonPart('parsed', parsed),
])

describe('remote sandbox protocol', () => {
  it.each([1, 3, 7, 4096])('reads parts split into %i-byte chunks', async chunkSize => {
    const parts = await readAll(responseOf(writer, chunked(body, chunkSize)))
    expect(parts.map(p => p.name)).toEqual(['page', 'html', 'screenshot', 'capturesEnd', 'parsed'])
    expect(readJsonPart(parts[0], 'page')).toEqual({
      statusCode: 200,
      url: 'https://example.com/',
    })
    expect(parts[1].text).toBe(html)
    expect(Buffer.compare(Buffer.from(parts[2].bytes), screenshot)).toBe(0)
    expect(readJsonPart(parts[3], 'capturesEnd')).toEqual({})
    expect(readJsonPart(parts[4], 'parsed')).toEqual(parsed)
  })

  it('yields each part before the next one is written', async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start: c => void (controller = c),
    })
    const parts = readParts(responseOf(writer, stream))
    controller.enqueue(writer.start())
    controller.enqueue(Buffer.concat(writer.part(jsonPart('contentType', { contentType: 'text/html' }))))
    const first = await parts.next()
    expect(first.done).toBe(false)
    if (first.done === true) {
      throw new Error('Expected first part')
    }
    expect(readJsonPart(first.value, 'contentType')).toEqual({
      contentType: 'text/html',
    })
    controller.enqueue(Buffer.concat(writer.part(jsonPart('metadata', null), { last: true })))
    controller.close()
    const second = await parts.next()
    expect(second.done).toBe(false)
    if (second.done === false) {
      expect(second.value.name).toBe('metadata')
    }
    expect((await parts.next()).done).toBe(true)
  })

  it('throws on an error part', async () => {
    const failed = writer.body([
      jsonPart('page', { statusCode: 200, url: 'https://example.com/' }),
      jsonPart('error', { message: 'the parse timed out' }),
    ])
    await expect(readAll(responseOf(writer, chunked(failed, 16)))).rejects.toThrow(
      'The remote sandbox failed: the parse timed out',
    )
  })

  it.each([3, 40])('rejects a response cut off %i bytes before the end', async cut => {
    await expect(readAll(responseOf(writer, chunked(body.subarray(0, body.length - cut), 5)))).rejects.toThrow()
  })

  const ctx = {
    jobId: 'job',
    bookmarkId: 'bookmark',
    userId: 'user',
    url: 'https://example.com/',
    runProxy: {},
    browserCrawlingEnabled: true,
  }

  function requestOf(params: object, attachments?: { html?: string; file?: Uint8Array }) {
    const { contentType, body } = encodeRequest(params, attachments)
    return new Request('http://remote/archive-page', {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
    })
  }

  it('round-trips a request with its html', async () => {
    expect(
      await decodeRequest(requestOf({ ctx, url: 'https://example.com/' }, { html }), zArchivePageRequestSchema),
    ).toEqual({ ctx, url: 'https://example.com/', html })
  })

  it('rejects a request missing its required html', async () => {
    expect(await decodeRequest(requestOf({ ctx, url: 'https://example.com/' }), zArchivePageRequestSchema)).toBeNull()
  })

  it('round-trips a request with its file as is', async () => {
    // Bytes that aren't valid UTF-8, and a CRLF followed by dashes.
    const file = Uint8Array.from(Buffer.from('2550fffe0d0a2d2d', 'hex'))
    const decoded = await decodeRequest(requestOf({ jobId: 'job' }, { file }), zProcessAssetRequestSchema)
    expect(decoded?.jobId).toBe('job')
    expect(Buffer.compare(Buffer.from(decoded!.file), file)).toBe(0)
  })

  it('rejects a request missing its required file', async () => {
    expect(await decodeRequest(requestOf({ jobId: 'job' }, { html }), zProcessAssetRequestSchema)).toBeNull()
  })
})
