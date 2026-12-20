import type { TestDB } from '../test-utils'
import type { VectorizeIndexBinding } from '@liteuni/litekeep-shared/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkRateLimit, enforceRateLimit } from '../../src/rate-limit/index'
import {
  createQdrantVectorize,
  deleteVectorsByIds,
  describeVectorize,
  queryVectors,
  resolveVectorize,
  upsertVectors,
} from '../../src/search/index'
import { ASSET_TYPES, optimizeBannerImage } from '../../src/storage/index'
import { buildTestContext, createTestEnv } from '../test-utils'

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function parseRequestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

function parseRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
}

function parseRequestHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  return new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
}

async function parseRequestJson(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  const raw =
    input instanceof Request && init?.body === undefined ? await input.clone().text() : String(init?.body ?? 'null')
  return JSON.parse(raw)
}

function createUnusedVectorizeMock() {
  const upsert = vi.fn(async () => ({ count: 0 }))
  const query = vi.fn(async () => ({ count: 0, matches: [] }))
  const deleteByIds = vi.fn(async () => ({ count: 0 }))
  const describe = vi.fn(async () => ({}))
  const binding: VectorizeIndexBinding = { upsert, query, deleteByIds, describe }
  return { binding, upsert, query, deleteByIds, describe }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('qdrant vectorize adapter', () => {
  it('maps CUID2 IDs deterministically to UUIDv5, preserves valid UUIDs, and recovers original IDs', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { status: 'completed' }, status: 'ok' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: {
              points: [
                { id: 'placeholder', score: 0.91, payload: { _id: 'clh3x9abc0000def123456789', _namespace: 'user-1' } },
                { id: '123e4567-e89b-12d3-a456-426614174000', score: 0.55 },
              ],
            },
            status: 'ok',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { status: 'completed' }, status: 'ok' }), { status: 200 }),
      )
    const adapter = createQdrantVectorize({
      endpointUrl: 'https://qdrant.example.com',
      apiKey: 'qdrant-secret',
      collection: 'my bookmarks',
    })

    const cuid = 'clh3x9abc0000def123456789'
    const existingUuid = '123e4567-e89b-12d3-a456-426614174000'
    await adapter.upsert([
      { id: cuid, values: [0.1, 0.2, 0.3], namespace: 'user-1', metadata: { topic: 'ai' } },
      { id: existingUuid, values: new Float32Array([0.4, 0.5, 0.6]), namespace: 'user-2' },
    ])

    const [upsertInput, upsertInit] = fetchMock.mock.calls[0]
    expect(parseRequestUrl(upsertInput)).toBe('https://qdrant.example.com/collections/my%20bookmarks/points?wait=true')
    expect(parseRequestMethod(upsertInput, upsertInit)).toBe('PUT')
    expect(parseRequestHeaders(upsertInput, upsertInit).get('api-key')).toBe('qdrant-secret')

    const upsertBody = (await parseRequestJson(upsertInput, upsertInit)) as {
      points: { id: string; vector: number[]; payload: Record<string, unknown> }[]
    }
    const mappedUuid = upsertBody.points[0].id
    expect(mappedUuid).toMatch(uuidRegex)
    expect(upsertBody.points[0].payload).toEqual({ topic: 'ai', _id: cuid, _namespace: 'user-1' })
    expect(upsertBody.points[1].id).toBe(existingUuid)
    expect(upsertBody.points[1].payload).toEqual({ _id: existingUuid, _namespace: 'user-2' })

    const queryResult = await adapter.query([0.1, 0.2, 0.3], { topK: 5, namespace: 'user-1' })
    expect(queryResult).toEqual({
      count: 2,
      matches: [
        { id: cuid, score: 0.91 },
        { id: existingUuid, score: 0.55 },
      ],
    })
    const [searchInput, searchInit] = fetchMock.mock.calls[1]
    expect(parseRequestUrl(searchInput)).toBe('https://qdrant.example.com/collections/my%20bookmarks/points/query')
    expect(await parseRequestJson(searchInput, searchInit)).toEqual({
      query: [0.1, 0.2, 0.3],
      limit: 5,
      with_payload: true,
      with_vector: false,
      filter: { must: [{ key: '_namespace', match: { value: 'user-1' } }] },
    })

    await adapter.deleteByIds([cuid, existingUuid])
    const [deleteInput, deleteInit] = fetchMock.mock.calls[2]
    expect(parseRequestUrl(deleteInput)).toBe(
      'https://qdrant.example.com/collections/my%20bookmarks/points/delete?wait=true',
    )
    expect(await parseRequestJson(deleteInput, deleteInit)).toEqual({ points: [mappedUuid, existingUuid] })
  })

  it('auto-creates the collection and keyword index on upsert 404, ignoring index 409', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: { error: 'Not found' } }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: true, status: 'ok' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: { error: 'Already exists' } }), { status: 409 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { status: 'completed' }, status: 'ok' }), { status: 200 }),
      )
    const adapter = createQdrantVectorize({
      endpointUrl: 'https://qdrant.example.com',
      collection: 'litekeep',
    })

    const result = await adapter.upsert([{ id: 'bm_1', values: [1, 2, 3, 4], namespace: 'u1' }])
    expect(result).toEqual({ count: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(parseRequestUrl(fetchMock.mock.calls[1][0])).toBe('https://qdrant.example.com/collections/litekeep')
    expect(await parseRequestJson(fetchMock.mock.calls[1][0], fetchMock.mock.calls[1][1])).toEqual({
      vectors: { size: 4, distance: 'Cosine' },
    })
    expect(parseRequestUrl(fetchMock.mock.calls[2][0])).toBe(
      'https://qdrant.example.com/collections/litekeep/index?wait=true',
    )
    expect(await parseRequestJson(fetchMock.mock.calls[2][0], fetchMock.mock.calls[2][1])).toEqual({
      field_name: '_namespace',
      field_schema: 'keyword',
    })
    expect(parseRequestUrl(fetchMock.mock.calls[3][0])).toBe(
      'https://qdrant.example.com/collections/litekeep/points?wait=true',
    )
  })

  it('treats empty inputs and 404 on query/delete as no-ops and validates describe status', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const adapter = createQdrantVectorize({
      endpointUrl: 'https://qdrant.example.com',
      apiKey: 'secret',
      collection: 'litekeep',
    })

    expect(await adapter.upsert([])).toEqual({ count: 0 })
    expect(await adapter.deleteByIds([])).toEqual({ count: 0 })
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: { error: 'missing' } }), { status: 404 }))
    expect(await adapter.query([0.1, 0.2])).toEqual({ count: 0, matches: [] })

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: { error: 'missing' } }), { status: 404 }))
    expect(await adapter.deleteByIds(['bm_1'])).toEqual({ count: 0 })

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ result: { collections: [] }, status: 'ok' }), { status: 200 }),
    )
    expect(await adapter.describe()).toEqual({ collections: [] })
    expect(parseRequestUrl(fetchMock.mock.calls[2][0])).toBe('https://qdrant.example.com/collections')
    expect(parseRequestHeaders(fetchMock.mock.calls[2][0], fetchMock.mock.calls[2][1]).get('api-key')).toBe('secret')

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: { error: 'unauthorized' } }), { status: 401 }),
    )
    await expect(adapter.describe()).rejects.toThrow('401')
  })

  it('prefers VECTOR_STORE_URL over env.VECTORIZE across vectorize helpers', async () => {
    const unused = createUnusedVectorizeMock()
    const env = createTestEnv({
      VECTORIZE: unused.binding,
      VECTOR_STORE_URL: 'https://qdrant.example.com',
      VECTOR_STORE_COLLECTION: 'custom',
    })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { status: 'completed' }, status: 'ok' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: { points: [{ id: 'ignored', score: 0.88, payload: { _id: 'bm_cuid' } }] },
            status: 'ok',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { status: 'completed' }, status: 'ok' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { collections: [] }, status: 'ok' }), { status: 200 }),
      )

    expect(resolveVectorize(env)).not.toBe(unused.binding)
    await upsertVectors(env, [{ id: 'bm_cuid', values: [0.5, 0.5], namespace: 'u1' }])
    const queried = await queryVectors(env, { userId: 'u1', vector: [0.5, 0.5] })
    expect(queried.hits).toEqual([{ id: 'bm_cuid', score: 0.88 }])
    await deleteVectorsByIds(env, ['bm_cuid'])
    expect(await describeVectorize(env)).toBe(true)

    expect(fetchSpy).toHaveBeenCalledTimes(4)
    expect(unused.upsert).not.toHaveBeenCalled()
    expect(unused.query).not.toHaveBeenCalled()
    expect(unused.deleteByIds).not.toHaveBeenCalled()
    expect(unused.describe).not.toHaveBeenCalled()
  })
})

describe('http banner image optimization', () => {
  it('posts raw bytes, preserves existing query params, prefers IMAGES_HTTP_URL over env.IMAGES', async () => {
    const input = new Uint8Array(120).fill(7)
    const smaller = new Uint8Array(24).fill(3)
    const bindingInput = vi.fn()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(smaller, { status: 200 }))
    const env = createTestEnv({
      IMAGES: { input: bindingInput },
      IMAGES_HTTP_URL: 'https://images.example.com/resize?width=800&format=avif',
      IMAGES_AUTH_TOKEN: 'img-secret',
    })

    const result = await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_PNG)
    expect(result).toEqual({ image: smaller, contentType: ASSET_TYPES.IMAGE_WEBP })
    expect(bindingInput).not.toHaveBeenCalled()

    const [requestUrl, requestInit] = fetchSpy.mock.calls[0]
    const parsedUrl = new URL(parseRequestUrl(requestUrl))
    expect(parsedUrl.origin + parsedUrl.pathname).toBe('https://images.example.com/resize')
    expect(parsedUrl.searchParams.get('width')).toBe('800')
    expect(parsedUrl.searchParams.get('format')).toBe('avif')
    expect(parsedUrl.searchParams.get('quality')).toBe('80')
    expect(parsedUrl.searchParams.get('type')).toBe('webp')
    expect(parsedUrl.searchParams.get('fit')).toBe('scale-down')
    expect(parsedUrl.searchParams.get('nocrop')).toBe('true')
    expect(requestInit?.method).toBe('POST')
    expect(requestInit?.headers).toEqual({
      'Content-Type': ASSET_TYPES.IMAGE_PNG,
      Accept: 'image/webp, image/*',
      Authorization: 'Bearer img-secret',
      'API-Key': 'img-secret',
    })
    expect(requestInit?.body).toBe(input)
  })

  it('returns null for empty, larger, HTTP error, or rejected responses', async () => {
    const input = new Uint8Array(50).fill(1)
    const env = createTestEnv({ IMAGES_HTTP_URL: 'https://images.example.com/optimize' })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(new Uint8Array(0), { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array(60), { status: 200 }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockRejectedValueOnce(new Error('network down'))

    expect(await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_JPEG)).toBeNull()
    expect(await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_JPEG)).toBeNull()
    expect(await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_JPEG)).toBeNull()
    expect(await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_JPEG)).toBeNull()
    expect(await optimizeBannerImage(env, input, ASSET_TYPES.IMAGE_WEBP)).toBeNull()
    expect(fetchSpy).toHaveBeenCalledTimes(4)
  })
})

describe('redis rest rate limiter', () => {
  const rateLimitConfig = { name: 'bookmarkCreate', windowMs: 60_000, maxRequests: 2 }

  it('allows requests under limit, blocks over limit with resetInSeconds, and prefers REDIS_REST_URL', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_005_000)
    const windowId = Math.floor(1_700_000_005_000 / 60_000)
    const expectedResetInSeconds = Math.ceil(((windowId + 1) * 60_000 - 1_700_000_005_000) / 1000)
    const expectedRedisKey = `litekeep:rl:bookmarkCreate:user:u1:${windowId}`

    const bindingLimit = vi.fn(async () => ({ success: true }))
    const env = createTestEnv({
      RATE_LIMITING_ENABLED: 'true',
      RATE_LIMITER: { limit: bindingLimit },
      REDIS_REST_URL: 'https://redis.example.com',
      REDIS_REST_TOKEN: 'redis-secret',
    })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify([{ result: [2, 2] }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ result: [3, 2] }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ result: [4, 2] }]), { status: 200 }))

    expect(await checkRateLimit(env, rateLimitConfig, 'user:u1')).toEqual({ allowed: true })
    expect(await checkRateLimit(env, rateLimitConfig, 'user:u1')).toEqual({
      allowed: false,
      resetInSeconds: expectedResetInSeconds,
    })

    const ctx = buildTestContext({} as TestDB, { id: 'u1', role: 'user' }, { type: 'session' }, null, env)
    await expect(enforceRateLimit(ctx, rateLimitConfig)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      status: 429,
      message: `Too many requests. Please try again in ${expectedResetInSeconds} seconds.`,
    })

    expect(bindingLimit).not.toHaveBeenCalled()
    const [requestUrl, requestInit] = fetchSpy.mock.calls[0]
    expect(parseRequestUrl(requestUrl)).toBe('https://redis.example.com/pipeline')
    expect(parseRequestMethod(requestUrl, requestInit)).toBe('POST')
    expect(parseRequestHeaders(requestUrl, requestInit).get('authorization')).toBe('Bearer redis-secret')
    const body = (await parseRequestJson(requestUrl, requestInit)) as unknown[][]
    expect(body[0]?.[0]).toBe('eval')
    expect(body[0]?.[3]).toBe(expectedRedisKey)
  })

  it('propagates HTTP and Redis errors', async () => {
    const env = createTestEnv({
      RATE_LIMITING_ENABLED: 'true',
      REDIS_REST_URL: 'https://redis.example.com',
    })
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('server error', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ error: 'WRONGTYPE' }]), { status: 200 }))

    await expect(checkRateLimit(env, rateLimitConfig, 'user:u1')).rejects.toThrow()
    await expect(checkRateLimit(env, rateLimitConfig, 'user:u1')).rejects.toThrow('WRONGTYPE')
  })
})
