import { describe, expect, it } from 'vitest'
import { parseServerConfig } from './config'

describe('parseServerConfig embedding dimensions and provider selection', () => {
  it('defaults to 768 when Workers AI is the active embedding provider', () => {
    const config = parseServerConfig({ AI: { run: async () => ({}) } })
    expect(config.embedding.hasOpenAiConfig).toBe(false)
    expect(config.embedding.dimensions).toBe(768)
    expect(config.embedding.textModel).toBe('text-embedding-3-small')
  })

  it('does not treat a custom OPENAI_BASE_URL without EMBEDDING_* as OpenAI embeddings', () => {
    const withAi = parseServerConfig({
      AI: { run: async () => ({}) },
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
    })
    expect(withAi.embedding.hasOpenAiConfig).toBe(false)
    expect(withAi.embedding.isConfigured).toBe(true)
    expect(withAi.embedding.dimensions).toBe(768)

    const withoutAi = parseServerConfig({
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
    })
    expect(withoutAi.embedding.hasOpenAiConfig).toBe(false)
    expect(withoutAi.embedding.isConfigured).toBe(false)
  })

  it('enables OpenAI embeddings for default OpenAI or explicit EMBEDDING_* config', () => {
    const defaultOpenAi = parseServerConfig({ AI: { run: async () => ({}) }, OPENAI_API_KEY: 'sk-test' })
    expect(defaultOpenAi.embedding.hasOpenAiConfig).toBe(true)
    expect(defaultOpenAi.embedding.dimensions).toBe(1536)

    const explicitModel = parseServerConfig({
      AI: { run: async () => ({}) },
      OPENAI_API_KEY: 'sk-gateway',
      OPENAI_BASE_URL: 'http://127.0.0.1:3425/v1',
      EMBEDDING_TEXT_MODEL: 'custom-embed',
    })
    expect(explicitModel.embedding.hasOpenAiConfig).toBe(true)
    expect(explicitModel.embedding.textModel).toBe('custom-embed')
    expect(explicitModel.embedding.dimensions).toBe(1536)

    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_OPENAI_API_KEY: 'sk-embed' }).embedding,
    ).toMatchObject({ hasOpenAiConfig: true, dimensions: 1536 })
    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_OPENAI_BASE_URL: 'https://embed.example.test/v1' })
        .embedding,
    ).toMatchObject({ hasOpenAiConfig: true, dimensions: 1536 })
  })

  it('defaults to 1536 when AI is unbound and respects explicit EMBEDDING_DIMENSIONS', () => {
    expect(parseServerConfig({}).embedding.dimensions).toBe(1536)
    expect(
      parseServerConfig({ AI: { run: async () => ({}) }, EMBEDDING_DIMENSIONS: '1024' }).embedding.dimensions,
    ).toBe(1024)
  })
})
