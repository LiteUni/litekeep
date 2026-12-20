import type { InferenceClient, OpenAIInferenceConfig, PromptMessages } from '@liteuni/litekeep-shared/inference'
import { OpenAIInferenceClient, parseJsonFromLlmResponse } from '@liteuni/litekeep-shared/inference'
import { z } from 'zod'
import { config } from './config'

export interface TagInferenceResult {
  tags: string[]
  promptTokens?: number
  cachedTokens?: number
}

export function createInferenceClient(modelName: string): InferenceClient {
  const inferenceConfig: OpenAIInferenceConfig = {
    apiKey: config.OPENAI_API_KEY,
    baseURL: config.OPENAI_BASE_URL,
    serviceTier: config.OPENAI_SERVICE_TIER,
    textModel: modelName,
    imageModel: modelName,
    contextLength: config.INFERENCE_CONTEXT_LENGTH,
    maxOutputTokens: config.INFERENCE_MAX_OUTPUT_TOKENS,
    useMaxCompletionTokens: config.INFERENCE_USE_MAX_COMPLETION_TOKENS,
    outputSchema: 'structured',
    reasoningEffort: config.INFERENCE_REASONING_EFFORT,
  }

  return new OpenAIInferenceClient(inferenceConfig)
}

export async function inferTags(
  inferenceClient: InferenceClient,
  messages: PromptMessages,
  cacheKey: string,
): Promise<TagInferenceResult> {
  const tagsSchema = z.object({
    tags: z.array(z.string()),
  })

  const response = await inferenceClient.inferFromText(messages.user, {
    schema: tagsSchema,
    systemPrompt: messages.system,
    cacheKey,
  })

  const parsed = tagsSchema.safeParse(parseJsonFromLlmResponse(response.response))
  if (!parsed.success) {
    throw new Error(`Failed to parse model response: ${parsed.error.message}`)
  }

  return {
    tags: parsed.data.tags,
    promptTokens: response.promptTokens,
    cachedTokens: response.cachedTokens,
  }
}
