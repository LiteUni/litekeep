import type { ServerConfig } from '../config/config'
import type { LitekeepEnv, WorkersAiBinding } from '../config/env'
import type { Message } from '@xsai/shared-chat'
import { embedMany } from '@xsai/embed'
import { APICallError, responseJSON } from '@xsai/shared'
import { chat } from '@xsai/shared-chat'
import { z } from 'zod'
import { getServerConfig } from '../config/config'
import logger from '../config/logger'

export interface InferenceResponse {
  response: string
  totalTokens: number | undefined
  promptTokens?: number
  cachedTokens?: number
}

export interface EmbeddingResponse {
  embeddings: number[][]
  totalTokens: number | undefined
  promptTokens: number | undefined
}

export interface InferenceOptions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodSchema<any> | null
  abortSignal?: AbortSignal
  systemPrompt?: string
  cacheKey?: string
}

export interface EmbeddingClient {
  generateEmbeddingFromText: (inputs: string[]) => Promise<EmbeddingResponse>
}

export interface InferenceClient extends EmbeddingClient {
  inferFromText: (prompt: string, opts: Partial<InferenceOptions>) => Promise<InferenceResponse>
  inferFromImage: (
    prompt: string,
    contentType: string,
    image: string,
    opts: Partial<InferenceOptions>,
  ) => Promise<InferenceResponse>
}

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
export type OutputSchemaMode = 'structured' | 'json' | 'plain'

export interface OpenAIInferenceConfig {
  apiKey: string
  baseURL?: string
  timeoutSec?: number
  serviceTier?: 'auto' | 'default' | 'flex'
  textModel: string
  imageModel: string
  embeddingModel?: string
  embeddingDimensions?: number
  embeddingDimensionOverride?: number
  contextLength: number
  maxOutputTokens: number
  useMaxCompletionTokens: boolean
  reasoningEffort?: ReasoningEffort
  /** Non-reasoning image models (e.g. gpt-4o-mini) reject reasoning_effort, so keep it separate */
  imageReasoningEffort?: ReasoningEffort
  outputSchema: OutputSchemaMode
}

export interface OpenAIEmbeddingConfig {
  apiKey: string
  baseURL?: string
  timeoutSec?: number
  textModel?: string
  dimensions?: number
  dimensionOverride?: number
}

export interface WorkersAiInferenceConfig {
  ai: WorkersAiBinding
  textModel: string
  visionModel: string
  embeddingModel: string
  maxOutputTokens: number
}

const defaultOpenAIBaseUrl = 'https://api.openai.com/v1'
const defaultInferenceOptions: InferenceOptions = { schema: null }
const remoteOnlyBindingPattern = /needs to be run remotely/i
const openAIDefaultHeaders: Record<string, string> = {
  'X-Title': 'LiteKeep',
  'HTTP-Referer': 'https://github.com/LiteUni/litekeep',
}

// Wrap globalThis.fetch so detached calls preserve Workers binding and honor test stubs
const boundFetch: typeof fetch = async (input, init) => globalThis.fetch(input, init)

export function isRemoteOnlyBindingError(error: unknown): boolean {
  if (error === null || error === undefined) {
    return false
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message
        : String(error)
  if (remoteOnlyBindingPattern.test(message)) {
    return true
  }
  if (typeof error === 'object' && 'cause' in error && error.cause !== undefined && error.cause !== null) {
    return isRemoteOnlyBindingError(error.cause)
  }
  return false
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(item => typeof item === 'number')
}

function isNumberArray2D(value: unknown): value is number[][] {
  return Array.isArray(value) && value.every(isNumberArray)
}

function normalizeBaseUrl(baseURL?: string): string {
  return (baseURL ?? defaultOpenAIBaseUrl).replace(/\/+$/, '')
}

function validateEmbeddingDimensions(embeddings: number[][], expectedDimensions: number): void {
  for (const [index, embedding] of embeddings.entries()) {
    if (embedding.length !== expectedDimensions) {
      throw new Error(
        `Got embedding response item ${index} with ${embedding.length} dimensions from inference provider; expected ${expectedDimensions} configured by EMBEDDING_DIMENSIONS`,
      )
    }
  }
}

function parseEmbeddingResponse(response: unknown): number[][] {
  if (response === null || response === undefined || typeof response !== 'object') {
    throw new Error('Got invalid embedding response from inference provider')
  }

  if ('data' in response && Array.isArray(response.data)) {
    const items: unknown[] = response.data
    if (isNumberArray2D(items)) {
      return items
    }
    return items.map(item => {
      if (
        item !== null &&
        item !== undefined &&
        typeof item === 'object' &&
        'embedding' in item &&
        isNumberArray(item.embedding)
      ) {
        return item.embedding
      }
      throw new Error('Got embedding response item without a numeric embedding array')
    })
  }

  if ('embeddings' in response && isNumberArray2D(response.embeddings)) {
    return response.embeddings
  }

  if ('embedding' in response && isNumberArray(response.embedding)) {
    return [response.embedding]
  }

  const keys = Object.keys(response).join(', ')
  throw new Error(`Got embedding response with unsupported shape from inference provider. Keys: ${keys}`)
}

function getNumericField(value: Record<string, unknown>, field: string): number | undefined {
  const raw = value[field]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
}

function getNonNegativeNumericField(value: Record<string, unknown>, field: string): number | undefined {
  const raw = value[field]
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined
}

function parseTokenUsage(response: unknown): {
  promptTokens: number | undefined
  totalTokens: number | undefined
  cachedTokens: number | undefined
} {
  if (response === null || response === undefined || typeof response !== 'object') {
    return { promptTokens: undefined, totalTokens: undefined, cachedTokens: undefined }
  }

  const responseObj = response as Record<string, unknown>
  const usage = responseObj.usage
  if (usage !== null && usage !== undefined && typeof usage === 'object') {
    const usageObj = usage as Record<string, unknown>
    const promptDetails = usageObj.prompt_tokens_details
    const cachedTokens =
      (promptDetails !== null && promptDetails !== undefined && typeof promptDetails === 'object'
        ? getNonNegativeNumericField(promptDetails as Record<string, unknown>, 'cached_tokens')
        : undefined) ??
      getNonNegativeNumericField(usageObj, 'prompt_cache_hit_tokens') ??
      getNonNegativeNumericField(usageObj, 'cache_read_input_tokens')
    return {
      promptTokens: getNumericField(usageObj, 'prompt_tokens'),
      totalTokens: getNumericField(usageObj, 'total_tokens'),
      cachedTokens,
    }
  }

  const promptTokens =
    getNumericField(responseObj, 'prompt_eval_count') ?? getNumericField(responseObj, 'prompt_tokens')
  const totalTokens =
    getNumericField(responseObj, 'total_tokens') ?? getNumericField(responseObj, 'eval_count') ?? promptTokens

  return { promptTokens, totalTokens, cachedTokens: undefined }
}

function mapOpenAIResponseFormat(schema: z.ZodSchema | null, outputSchema: OutputSchemaMode) {
  if (schema === null) {
    return undefined
  }
  if (outputSchema === 'structured') {
    return {
      type: 'json_schema' as const,
      json_schema: {
        name: 'schema',
        schema: z.toJSONSchema(schema),
      },
    }
  }
  if (outputSchema === 'json') {
    return { type: 'json_object' as const }
  }
  return undefined
}

function buildAbortSignal(timeoutSec?: number, abortSignal?: AbortSignal): AbortSignal | undefined {
  const timeoutSignal = timeoutSec !== undefined ? AbortSignal.timeout(timeoutSec * 1000) : undefined
  if (timeoutSignal && abortSignal) {
    return AbortSignal.any([abortSignal, timeoutSignal])
  }
  return abortSignal ?? timeoutSignal
}

function formatOpenAIApiError(error: unknown): unknown {
  return error instanceof APICallError
    ? new Error(`OpenAI API request failed (${error.statusCode}): ${error.responseBody ?? ''}`)
    : error
}

function shouldRetryWithoutCacheKey(error: unknown, promptCacheKey: string | undefined): error is APICallError {
  return (
    error instanceof APICallError &&
    (error.statusCode === 400 || error.statusCode === 422) &&
    promptCacheKey !== undefined &&
    /prompt_cache_key|extra_forbidden/i.test(error.responseBody ?? '')
  )
}

function buildCacheKeyRetryRequest<T extends { promptCacheKey?: string; user?: string }>(
  request: T,
  errorText: string,
): Omit<T, 'promptCacheKey' | 'user'> & { user?: string } {
  const { promptCacheKey: _ignoredCacheKey, user: existingUser, ...withoutCacheKey } = request
  if (/\buser\b/i.test(errorText) || existingUser === undefined) {
    return withoutCacheKey
  }
  return { ...withoutCacheKey, user: existingUser }
}

async function postOpenAIChat(
  config: { apiKey: string; baseURL?: string; timeoutSec?: number },
  options: {
    model: string
    messages: Message[]
    promptCacheKey?: string
    user?: string
    serviceTier?: 'auto' | 'default' | 'flex'
    maxCompletionTokens?: number
    maxTokens?: number
    responseFormat?: ReturnType<typeof mapOpenAIResponseFormat>
    reasoningEffort?: ReasoningEffort
  },
  abortSignal?: AbortSignal,
  extraHeaders?: Record<string, string>,
): Promise<ChatCompletionShape> {
  const { reasoningEffort, ...restOptions } = options
  const baseRequest = {
    apiKey: config.apiKey,
    baseURL: normalizeBaseUrl(config.baseURL),
    headers: { ...openAIDefaultHeaders, ...extraHeaders },
    abortSignal: buildAbortSignal(config.timeoutSec, abortSignal),
    fetch: boundFetch,
    ...restOptions,
    // @xsai/shared-chat@0.5.1 omits 'low' from its reasoningEffort union
    ...(reasoningEffort !== undefined ? { reasoning_effort: reasoningEffort } : {}),
  }
  const send = async (request: Parameters<typeof chat>[0]) => responseJSON<ChatCompletionShape>(await chat(request))

  try {
    return await send(baseRequest)
  } catch (error) {
    if (!shouldRetryWithoutCacheKey(error, options.promptCacheKey)) {
      throw formatOpenAIApiError(error)
    }
    const retryRequest = buildCacheKeyRetryRequest(baseRequest, error.responseBody ?? '')
    try {
      return await send(retryRequest)
    } catch (retryError) {
      throw formatOpenAIApiError(retryError)
    }
  }
}

interface ChatCompletionShape {
  choices?: Array<{
    message?: {
      content?: string | null
      refusal?: string | null
    }
    finish_reason?: string | null
  }>
  usage?: {
    total_tokens?: number
  }
}

const leadingThinkPattern = /^(?:<think>[\s\S]*?<\/think>\s*)+/

export function parseJsonFromLlmResponse(response: string): unknown {
  const trimmed = response.trim()
  let parseError: unknown
  try {
    return JSON.parse(trimmed)
  } catch (error) {
    parseError = error
  }
  const fenced = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/i.exec(trimmed)
  if (fenced) {
    try {
      return JSON.parse(fenced[1])
    } catch {
      // Fall through to object extraction
    }
  }
  const objectMatch = /\{[\s\S]*\}/.exec(trimmed)
  if (objectMatch) {
    try {
      return JSON.parse(objectMatch[0])
    } catch {
      // Re-throw the original parse error below
    }
  }
  throw parseError
}

function extractOpenAIMessageContent(chatCompletion: ChatCompletionShape, opts: { allowEmpty: boolean }): string {
  const choices = chatCompletion.choices ?? []
  if (choices.length === 0) {
    throw new Error('Got no choices in the response from OpenAI')
  }
  const choice = choices[0]
  const content = choice.message?.content
  if (content !== null && content !== undefined && content !== '') {
    if (content.startsWith('<think>') && content.includes('</think>')) {
      const stripped = content.replace(leadingThinkPattern, '')
      if (stripped !== '' || opts.allowEmpty) {
        return stripped
      }
    }
    return content
  }
  const refusal = choice.message?.refusal
  if (refusal !== null && refusal !== undefined && refusal !== '') {
    throw new Error(`OpenAI refused the request: ${refusal}`)
  }
  if (choice.finish_reason === 'length') {
    throw new Error(
      "Got no message content from OpenAI: the model hit the output token limit (INFERENCE_MAX_OUTPUT_TOKENS) before producing an answer. If you're using a reasoning model, consider increasing INFERENCE_MAX_OUTPUT_TOKENS.",
    )
  }
  if (opts.allowEmpty && choice.finish_reason === 'stop') {
    return ''
  }
  throw new Error(`Got no message content from OpenAI (finish_reason: ${String(choice.finish_reason)})`)
}

async function requestOpenAIEmbeddings(config: OpenAIEmbeddingConfig, inputs: string[]): Promise<EmbeddingResponse> {
  const defaults = getServerConfig().embedding
  const dimensionOverride = config.dimensionOverride ?? defaults.textModelDimensionOverride
  try {
    const embedResult = await embedMany({
      apiKey: config.apiKey,
      baseURL: normalizeBaseUrl(config.baseURL),
      headers: openAIDefaultHeaders,
      abortSignal: buildAbortSignal(config.timeoutSec),
      fetch: boundFetch,
      model: config.textModel ?? defaults.textModel,
      input: inputs,
      encodingFormat: 'float',
      ...(dimensionOverride !== undefined ? { dimensions: dimensionOverride } : {}),
    })
    validateEmbeddingDimensions(embedResult.embeddings, config.dimensions ?? defaults.dimensions)
    const usage = parseTokenUsage({ usage: embedResult.usage })
    return { embeddings: embedResult.embeddings, ...usage }
  } catch (error) {
    throw formatOpenAIApiError(error)
  }
}

function extractWorkersAiText(result: unknown): string {
  if (typeof result === 'string') {
    return result
  }
  if (result !== null && typeof result === 'object') {
    if ('response' in result && typeof result.response === 'string') {
      return result.response
    }
    if ('choices' in result && Array.isArray(result.choices)) {
      return extractOpenAIMessageContent(result as ChatCompletionShape, { allowEmpty: true })
    }
  }
  throw new Error('Got invalid text response from Workers AI')
}

export class InferenceClientFactory {
  static build(env?: LitekeepEnv): InferenceClient | null {
    const config = getServerConfig(env)
    if (config.inference.openAIApiKey !== undefined && config.inference.openAIApiKey !== '') {
      return OpenAIInferenceClient.fromConfig(config)
    }
    if (env?.AI !== undefined) {
      return new WorkersAiInferenceClient({
        ai: env.AI,
        textModel: config.inference.workersAiTextModel,
        visionModel: config.inference.workersAiVisionModel,
        embeddingModel: config.inference.workersAiEmbeddingModel,
        maxOutputTokens: config.inference.maxOutputTokens,
      })
    }
    return null
  }
}

export class EmbeddingClientFactory {
  static build(env?: LitekeepEnv): EmbeddingClient | null {
    const config = getServerConfig(env)
    if (config.embedding.hasOpenAiConfig) {
      const apiKey = config.embedding.openAIApiKey ?? config.inference.openAIApiKey
      if (apiKey === undefined || apiKey === '') {
        logger.error('EMBEDDING_OPENAI_API_KEY or OPENAI_API_KEY must be set when using EMBEDDING_OPENAI_BASE_URL')
        return null
      }
      return new OpenAIEmbeddingClient({
        apiKey,
        baseURL: config.embedding.openAIBaseUrl ?? config.inference.openAIBaseUrl,
        timeoutSec: config.inference.openAITimeoutSec,
        textModel: config.embedding.textModel,
        dimensions: config.embedding.dimensions,
        dimensionOverride: config.embedding.textModelDimensionOverride,
      })
    }
    if (env?.AI !== undefined) {
      return new WorkersAiInferenceClient({
        ai: env.AI,
        textModel: config.inference.workersAiTextModel,
        visionModel: config.inference.workersAiVisionModel,
        embeddingModel: config.inference.workersAiEmbeddingModel,
        maxOutputTokens: config.inference.maxOutputTokens,
      })
    }
    return null
  }
}

export class OpenAIEmbeddingClient implements EmbeddingClient {
  private readonly config: OpenAIEmbeddingConfig

  constructor(config: OpenAIEmbeddingConfig) {
    this.config = config
  }

  async generateEmbeddingFromText(inputs: string[]): Promise<EmbeddingResponse> {
    return requestOpenAIEmbeddings(this.config, inputs)
  }
}

export class OpenAIInferenceClient implements InferenceClient {
  private readonly config: OpenAIInferenceConfig

  constructor(config: OpenAIInferenceConfig) {
    this.config = config
  }

  static fromConfig(config: Readonly<ServerConfig> = getServerConfig()): OpenAIInferenceClient {
    return new OpenAIInferenceClient({
      apiKey: config.inference.openAIApiKey!,
      baseURL: config.inference.openAIBaseUrl,
      timeoutSec: config.inference.openAITimeoutSec,
      serviceTier: config.inference.openAIServiceTier,
      textModel: config.inference.textModel,
      imageModel: config.inference.imageModel,
      embeddingModel: config.embedding.textModel,
      embeddingDimensions: config.embedding.dimensions,
      embeddingDimensionOverride: config.embedding.textModelDimensionOverride,
      contextLength: config.inference.contextLength,
      maxOutputTokens: config.inference.maxOutputTokens,
      useMaxCompletionTokens: config.inference.useMaxCompletionTokens,
      outputSchema: config.inference.outputSchema,
      reasoningEffort: config.inference.openAIReasoningEffort,
      imageReasoningEffort: config.inference.openAIImageReasoningEffort,
    })
  }

  async inferFromText(prompt: string, opts: Partial<InferenceOptions>): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = { ...defaultInferenceOptions, ...opts }
    const responseFormat = mapOpenAIResponseFormat(optsWithDefaults.schema, this.config.outputSchema)
    const hasSystemPrompt = optsWithDefaults.systemPrompt !== undefined && optsWithDefaults.systemPrompt !== ''
    const hasCacheKey = optsWithDefaults.cacheKey !== undefined && optsWithDefaults.cacheKey !== ''
    const messages: Message[] = hasSystemPrompt
      ? [
          { role: 'system', content: optsWithDefaults.systemPrompt! },
          { role: 'user', content: prompt },
        ]
      : [{ role: 'user', content: prompt }]
    const headers = hasCacheKey ? { 'x-session-id': optsWithDefaults.cacheKey! } : undefined
    const chatCompletion = await postOpenAIChat(
      this.config,
      {
        model: this.config.textModel,
        messages,
        ...(hasCacheKey ? { promptCacheKey: optsWithDefaults.cacheKey, user: optsWithDefaults.cacheKey } : {}),
        ...(this.config.serviceTier ? { serviceTier: this.config.serviceTier } : {}),
        ...(this.config.useMaxCompletionTokens
          ? { maxCompletionTokens: this.config.maxOutputTokens }
          : { maxTokens: this.config.maxOutputTokens }),
        ...(responseFormat ? { responseFormat } : {}),
        ...(this.config.reasoningEffort !== undefined ? { reasoningEffort: this.config.reasoningEffort } : {}),
      },
      optsWithDefaults.abortSignal,
      headers,
    )
    const response = extractOpenAIMessageContent(chatCompletion, { allowEmpty: false })
    const usage = parseTokenUsage(chatCompletion)
    return {
      response,
      totalTokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedTokens,
    }
  }

  async inferFromImage(
    prompt: string,
    contentType: string,
    image: string,
    opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = { ...defaultInferenceOptions, ...opts }
    const responseFormat = mapOpenAIResponseFormat(optsWithDefaults.schema, this.config.outputSchema)
    const hasSystemPrompt = optsWithDefaults.systemPrompt !== undefined && optsWithDefaults.systemPrompt !== ''
    const hasCacheKey = optsWithDefaults.cacheKey !== undefined && optsWithDefaults.cacheKey !== ''
    const userMessage: Message = {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        {
          type: 'image_url',
          image_url: {
            url: `data:${contentType};base64,${image}`,
            detail: 'low',
          },
        },
      ],
    }
    const messages: Message[] = hasSystemPrompt
      ? [{ role: 'system', content: optsWithDefaults.systemPrompt! }, userMessage]
      : [userMessage]
    const headers = hasCacheKey ? { 'x-session-id': optsWithDefaults.cacheKey! } : undefined
    const chatCompletion = await postOpenAIChat(
      this.config,
      {
        model: this.config.imageModel,
        messages,
        ...(hasCacheKey ? { promptCacheKey: optsWithDefaults.cacheKey, user: optsWithDefaults.cacheKey } : {}),
        ...(this.config.serviceTier ? { serviceTier: this.config.serviceTier } : {}),
        ...(this.config.useMaxCompletionTokens
          ? { maxCompletionTokens: this.config.maxOutputTokens }
          : { maxTokens: this.config.maxOutputTokens }),
        ...(responseFormat ? { responseFormat } : {}),
        ...(this.config.imageReasoningEffort !== undefined
          ? { reasoningEffort: this.config.imageReasoningEffort }
          : {}),
      },
      optsWithDefaults.abortSignal,
      headers,
    )
    // Free-form image prompts (e.g. OCR) can legitimately return empty text
    const response = extractOpenAIMessageContent(chatCompletion, { allowEmpty: optsWithDefaults.schema === null })
    const usage = parseTokenUsage(chatCompletion)
    return {
      response,
      totalTokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedTokens,
    }
  }

  async generateEmbeddingFromText(inputs: string[]): Promise<EmbeddingResponse> {
    return requestOpenAIEmbeddings(
      {
        apiKey: this.config.apiKey,
        baseURL: this.config.baseURL,
        timeoutSec: this.config.timeoutSec,
        textModel: this.config.embeddingModel,
        dimensions: this.config.embeddingDimensions,
        dimensionOverride: this.config.embeddingDimensionOverride,
      },
      inputs,
    )
  }
}

export class WorkersAiInferenceClient implements InferenceClient {
  private readonly config: WorkersAiInferenceConfig

  constructor(config: WorkersAiInferenceConfig) {
    this.config = config
  }

  async inferFromText(prompt: string, opts: Partial<InferenceOptions>): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = { ...defaultInferenceOptions, ...opts }
    optsWithDefaults.abortSignal?.throwIfAborted()
    const hasSystemPrompt = optsWithDefaults.systemPrompt !== undefined && optsWithDefaults.systemPrompt !== ''
    const messages = hasSystemPrompt
      ? [
          { role: 'system', content: optsWithDefaults.systemPrompt },
          { role: 'user', content: prompt },
        ]
      : [{ role: 'user', content: prompt }]
    const inputs: Record<string, unknown> = {
      messages,
      max_tokens: this.config.maxOutputTokens,
    }
    if (optsWithDefaults.schema !== null) {
      inputs.response_format = {
        type: 'json_schema',
        json_schema: z.toJSONSchema(optsWithDefaults.schema),
      }
    }
    const result = await this.config.ai.run(this.config.textModel, inputs)
    const usage = parseTokenUsage(result)
    return {
      response: extractWorkersAiText(result),
      totalTokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedTokens,
    }
  }

  async inferFromImage(
    prompt: string,
    contentType: string,
    image: string,
    opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = { ...defaultInferenceOptions, ...opts }
    optsWithDefaults.abortSignal?.throwIfAborted()
    const hasSystemPrompt = optsWithDefaults.systemPrompt !== undefined && optsWithDefaults.systemPrompt !== ''
    const userMessage = {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        {
          type: 'image_url',
          image_url: {
            url: `data:${contentType};base64,${image}`,
          },
        },
      ],
    }
    const result = await this.config.ai.run(this.config.visionModel, {
      messages: hasSystemPrompt
        ? [{ role: 'system', content: optsWithDefaults.systemPrompt }, userMessage]
        : [userMessage],
      max_tokens: this.config.maxOutputTokens,
    })
    const usage = parseTokenUsage(result)
    return {
      response: extractWorkersAiText(result),
      totalTokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedTokens,
    }
  }

  async generateEmbeddingFromText(inputs: string[]): Promise<EmbeddingResponse> {
    const result = await this.config.ai.run(this.config.embeddingModel, { text: inputs })
    const embeddings = parseEmbeddingResponse(result)
    const usage = parseTokenUsage(result)
    return { embeddings, ...usage }
  }
}
