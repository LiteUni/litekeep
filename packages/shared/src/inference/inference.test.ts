import type { LitekeepEnv } from '../config/env'
import type { OpenAIInferenceConfig } from './inference'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  EmbeddingClientFactory,
  InferenceClientFactory,
  isRemoteOnlyBindingError,
  OpenAIEmbeddingClient,
  OpenAIInferenceClient,
  parseJsonFromLlmResponse,
  WorkersAiInferenceClient,
} from './inference'

const defaultResponse = {
  choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
  usage: { total_tokens: 1 },
}

const tagSchema = z.object({ tags: z.array(z.string()) })

function makeConfig(outputSchema: OpenAIInferenceConfig['outputSchema']): OpenAIInferenceConfig {
  return {
    apiKey: 'test-key',
    baseURL: 'https://api.example.test/v1',
    textModel: 'test-text-model',
    imageModel: 'test-image-model',
    embeddingDimensions: 3,
    contextLength: 2048,
    maxOutputTokens: 1024,
    useMaxCompletionTokens: false,
    outputSchema,
  }
}

function completionWith(message: { content: string | null; refusal?: string | null }, finishReason: string) {
  return {
    choices: [{ message, finish_reason: finishReason }],
    usage: { total_tokens: 1 },
  }
}

describe('openAIInferenceClient', () => {
  const capturedBodies: Record<string, unknown>[] = []
  const capturedHeaders: Array<Record<string, string>> = []
  let nextResponse: unknown = defaultResponse
  let responseQueue: Array<{ status: number; body: unknown }> = []
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    const headersObj: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headersObj[key] = value
    })
    capturedHeaders.push(headersObj)
    const queued = responseQueue.shift()
    if (queued) {
      return new Response(typeof queued.body === 'string' ? queued.body : JSON.stringify(queued.body), {
        status: queued.status,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify(nextResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  beforeEach(() => {
    capturedBodies.length = 0
    capturedHeaders.length = 0
    responseQueue = []
    nextResponse = defaultResponse
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('omits response_format for schema-less text inference in json mode', async () => {
    const client = new OpenAIInferenceClient(makeConfig('json'))

    await client.inferFromText('summarize this text', { schema: null })

    expect(capturedBodies).toHaveLength(1)
    expect(capturedBodies[0].response_format).toBeUndefined()
  })

  it('keeps json_object for schema-backed text inference in json mode', async () => {
    const client = new OpenAIInferenceClient(makeConfig('json'))

    await client.inferFromText('infer tags as json', { schema: tagSchema })

    expect(capturedBodies[0].response_format).toEqual({ type: 'json_object' })
  })

  it('omits response_format for schema-less image inference in json mode', async () => {
    const client = new OpenAIInferenceClient(makeConfig('json'))

    await client.inferFromImage('describe this image', 'image/png', 'BASE64', { schema: null })

    expect(capturedBodies[0].response_format).toBeUndefined()
  })

  it('keeps structured response_format using z.toJSONSchema', async () => {
    const client = new OpenAIInferenceClient(makeConfig('structured'))

    await client.inferFromText('infer tags', { schema: tagSchema })

    expect(capturedBodies[0].response_format).toMatchObject({
      type: 'json_schema',
      json_schema: {
        name: 'schema',
        schema: {
          type: 'object',
          properties: { tags: { type: 'array', items: { type: 'string' } } },
        },
      },
    })
  })

  it('sends reasoningEffort for text and imageReasoningEffort only for images', async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig('structured'),
      reasoningEffort: 'none',
      imageReasoningEffort: 'high',
    })

    await client.inferFromText('infer tags', { schema: tagSchema })
    await client.inferFromImage('tag this image', 'image/png', 'BASE64', { schema: tagSchema })

    expect(capturedBodies[0].reasoning_effort).toBe('none')
    expect(capturedBodies[1].reasoning_effort).toBe('high')
  })

  it("doesn't apply the text reasoningEffort to image inference", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig('structured'),
      reasoningEffort: 'high',
    })

    await client.inferFromImage('tag this image', 'image/png', 'BASE64', { schema: tagSchema })

    expect(capturedBodies[0].reasoning_effort).toBeUndefined()
  })

  it('returns an empty string for schema-less image inference that produced no text', async () => {
    nextResponse = completionWith({ content: '' }, 'stop')
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    const res = await client.inferFromImage('ocr', 'image/png', 'BASE64', { schema: null })

    expect(res.response).toBe('')
  })

  it('still throws on empty schema-backed image inference', async () => {
    nextResponse = completionWith({ content: '' }, 'stop')
    const client = new OpenAIInferenceClient(makeConfig('json'))

    await expect(client.inferFromImage('tag this image', 'image/png', 'BASE64', { schema: tagSchema })).rejects.toThrow(
      /no message content/,
    )
  })

  it('still throws on empty text inference', async () => {
    nextResponse = completionWith({ content: '' }, 'stop')
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    await expect(client.inferFromText('summarize', { schema: null })).rejects.toThrow(/no message content/)
  })

  it('explains when the output token limit was hit', async () => {
    nextResponse = completionWith({ content: null }, 'length')
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    await expect(client.inferFromImage('ocr', 'image/png', 'BASE64', { schema: null })).rejects.toThrow(
      /INFERENCE_MAX_OUTPUT_TOKENS/,
    )
  })

  it('surfaces refusals', async () => {
    nextResponse = completionWith({ content: null, refusal: "I can't help with that" }, 'stop')
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    await expect(client.inferFromImage('ocr', 'image/png', 'BASE64', { schema: null })).rejects.toThrow(
      /refused the request: I can't help with that/,
    )
  })

  it('strips leading <think> blocks when stripped content is non-empty or allowEmpty is true', async () => {
    nextResponse = completionWith({ content: '<think>step 1</think>\n<think>step 2</think>Final summary.' }, 'stop')
    const client = new OpenAIInferenceClient(makeConfig('plain'))
    expect((await client.inferFromText('summarize', { schema: null })).response).toBe('Final summary.')

    nextResponse = completionWith({ content: '<think>only thinking</think>' }, 'stop')
    expect((await client.inferFromImage('ocr', 'image/png', 'BASE64', { schema: null })).response).toBe('')
    expect((await client.inferFromText('summarize', { schema: null })).response).toBe('<think>only thinking</think>')
  })

  it('sends system prompt, sticky cache headers/fields, and parses cachedTokens', async () => {
    nextResponse = {
      choices: [{ message: { content: '{"tags":["cf"]}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 299, total_tokens: 320, prompt_tokens_details: { cached_tokens: 256 } },
    }
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    const textRes = await client.inferFromText('user text', {
      schema: null,
      systemPrompt: 'static system',
      cacheKey: 'litekeep:tag-text:user-1',
    })
    expect(textRes).toEqual({
      response: '{"tags":["cf"]}',
      promptTokens: 299,
      totalTokens: 320,
      cachedTokens: 256,
    })
    expect(capturedHeaders[0]['x-session-id']).toBe('litekeep:tag-text:user-1')
    expect(capturedBodies[0]).toMatchObject({
      prompt_cache_key: 'litekeep:tag-text:user-1',
      user: 'litekeep:tag-text:user-1',
      messages: [
        { role: 'system', content: 'static system' },
        { role: 'user', content: 'user text' },
      ],
    })

    nextResponse = {
      choices: [{ message: { content: 'ocr text' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 200, total_tokens: 210, prompt_cache_hit_tokens: 128 },
    }
    const imgRes = await client.inferFromImage('transcribe', 'image/png', 'BASE64', {
      schema: null,
      systemPrompt: 'static ocr',
      cacheKey: 'litekeep:ocr:v1',
    })
    expect(imgRes.cachedTokens).toBe(128)
    expect(capturedHeaders[1]['x-session-id']).toBe('litekeep:ocr:v1')
    expect(capturedBodies[1].prompt_cache_key).toBe('litekeep:ocr:v1')
    expect(capturedBodies[1].user).toBe('litekeep:ocr:v1')
    expect((capturedBodies[1].messages as Array<{ role: string }>)[0].role).toBe('system')
  })

  it('retries once without prompt_cache_key on 400/422 and drops user only when mentioned', async () => {
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    responseQueue = [
      { status: 400, body: '{"error":"Unknown parameter: prompt_cache_key"}' },
      { status: 200, body: defaultResponse },
    ]
    await client.inferFromText('hello', { schema: null, cacheKey: 'litekeep:k1' })
    expect(capturedBodies).toHaveLength(2)
    expect(capturedBodies[1]).not.toHaveProperty('prompt_cache_key')
    expect(capturedBodies[1].user).toBe('litekeep:k1')

    capturedBodies.length = 0
    responseQueue = [
      { status: 422, body: '{"detail":"extra_forbidden: prompt_cache_key, user"}' },
      { status: 200, body: defaultResponse },
    ]
    await client.inferFromText('hello', { schema: null, cacheKey: 'litekeep:k2' })
    expect(capturedBodies).toHaveLength(2)
    expect(capturedBodies[1]).not.toHaveProperty('prompt_cache_key')
    expect(capturedBodies[1]).not.toHaveProperty('user')
  })

  it('generates and validates embeddings over fetch', async () => {
    nextResponse = {
      data: [{ embedding: [0.1, 0.2, 0.3] }],
      usage: { prompt_tokens: 4, total_tokens: 4 },
    }
    const client = new OpenAIInferenceClient(makeConfig('plain'))

    const result = await client.generateEmbeddingFromText(['hello'])

    expect(result).toEqual({
      embeddings: [[0.1, 0.2, 0.3]],
      promptTokens: 4,
      totalTokens: 4,
    })
  })
})

function makeTestEnv(overrides: Partial<LitekeepEnv> = {}): LitekeepEnv {
  const unused = () => {
    throw new Error('Unexpected binding call in inference test')
  }
  return {
    DB: { prepare: unused, batch: unused, exec: unused, dump: unused },
    ASSETS_BUCKET: { head: unused, get: unused, put: unused, delete: unused, list: unused },
    QUEUE: { send: unused, sendBatch: unused },
    ...overrides,
  }
}

describe('workersAiInferenceClient and factories', () => {
  it('runs text, vision, and embedding calls via env.AI', async () => {
    const run = vi.fn(async (model: string, inputs: Record<string, unknown>) => {
      if (model === '@cf/baai/bge-base-en-v1.5') {
        expect(inputs).toEqual({ text: ['hello'] })
        return { data: [[0.5, 0.6]] }
      }
      return { response: '{"tags":["cf"]}' }
    })
    const env = makeTestEnv({ AI: { run } })

    const client = InferenceClientFactory.build(env)
    expect(client).toBeInstanceOf(WorkersAiInferenceClient)
    expect(EmbeddingClientFactory.build(env)).toBeInstanceOf(WorkersAiInferenceClient)

    const textRes = await client!.inferFromText('tag this', { schema: tagSchema, systemPrompt: 'sys' })
    expect(textRes.response).toBe('{"tags":["cf"]}')
    expect(run).toHaveBeenCalledWith(
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      expect.objectContaining({
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'tag this' },
        ],
      }),
    )

    const imgRes = await client!.inferFromImage('ocr', 'image/png', 'BASE64', { schema: null, systemPrompt: 'img-sys' })
    expect(imgRes.response).toBe('{"tags":["cf"]}')
    expect(run).toHaveBeenCalledWith(
      '@cf/meta/llama-3.2-11b-vision-instruct',
      expect.objectContaining({
        messages: [{ role: 'system', content: 'img-sys' }, expect.objectContaining({ role: 'user' })],
      }),
    )

    const embedRes = await client!.generateEmbeddingFromText(['hello'])
    expect(embedRes.embeddings).toEqual([[0.5, 0.6]])
  })

  it('returns null when neither OPENAI_API_KEY nor env.AI is configured', () => {
    const env = makeTestEnv()
    expect(InferenceClientFactory.build(env)).toBeNull()
  })

  it('prefers OpenAI when OPENAI_API_KEY is set alongside env.AI', () => {
    const env = makeTestEnv({
      OPENAI_API_KEY: 'sk-test',
      AI: { run: vi.fn() },
    })
    expect(InferenceClientFactory.build(env)).toBeInstanceOf(OpenAIInferenceClient)
  })
  it('decouples EmbeddingClientFactory from custom OPENAI_BASE_URL without EMBEDDING_*', () => {
    const customGatewayWithoutEmbed = makeTestEnv({
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
    })
    expect(EmbeddingClientFactory.build(customGatewayWithoutEmbed)).toBeNull()

    const customGatewayWithAi = makeTestEnv({
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
      AI: { run: vi.fn() },
    })
    expect(EmbeddingClientFactory.build(customGatewayWithAi)).toBeInstanceOf(WorkersAiInferenceClient)

    const defaultOpenAi = makeTestEnv({
      OPENAI_API_KEY: 'sk-openai',
      AI: { run: vi.fn() },
    })
    expect(EmbeddingClientFactory.build(defaultOpenAi)).toBeInstanceOf(OpenAIEmbeddingClient)

    const explicitEmbedModel = makeTestEnv({
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
      EMBEDDING_TEXT_MODEL: 'custom-embed',
    })
    expect(EmbeddingClientFactory.build(explicitEmbedModel)).toBeInstanceOf(OpenAIEmbeddingClient)
  })
})

describe('parseJsonFromLlmResponse', () => {
  it('parses raw, fenced, and prose-prefixed JSON objects', () => {
    expect(parseJsonFromLlmResponse('  {"tags":["a"]}  ')).toEqual({ tags: ['a'] })
    expect(parseJsonFromLlmResponse('```json\n{"tags":["b"]}\n```')).toEqual({ tags: ['b'] })
    expect(parseJsonFromLlmResponse('Here you go:\n{"tags":["c"]}\nHope that helps!')).toEqual({ tags: ['c'] })
  })

  it('throws when no valid JSON object is present', () => {
    expect(() => parseJsonFromLlmResponse('not json at all')).toThrow(SyntaxError)
  })
})

describe('isRemoteOnlyBindingError', () => {
  it('matches case-insensitive remote-only binding errors including wrapped causes', () => {
    expect(isRemoteOnlyBindingError(new Error('Binding AI needs to be run remotely'))).toBe(true)
    expect(isRemoteOnlyBindingError(new Error('VECTORIZE NEEDS TO BE RUN REMOTELY'))).toBe(true)
    expect(
      isRemoteOnlyBindingError(new Error('failed', { cause: new Error('Binding VECTORIZE needs to be run remotely') })),
    ).toBe(true)
    expect(isRemoteOnlyBindingError({ message: 'Binding AI needs to be run remotely' })).toBe(true)
    expect(isRemoteOnlyBindingError('Binding AI needs to be run remotely')).toBe(true)
  })

  it('returns false for unrelated errors and nullish values', () => {
    expect(isRemoteOnlyBindingError(new Error('Network timeout'))).toBe(false)
    expect(isRemoteOnlyBindingError(null)).toBe(false)
    expect(isRemoteOnlyBindingError(undefined)).toBe(false)
  })
})
