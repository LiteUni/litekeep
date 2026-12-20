import type { TagInferenceResult } from './inferenceClient'
import type { Bookmark } from './types'
import type { InferenceClient } from '@liteuni/litekeep-shared/inference'
import { buildTextTaggingMessages } from '@liteuni/litekeep-shared/inference/prompts.server'
import { inferTags } from './inferenceClient'

function extractBookmarkContent(bookmark: Bookmark): string {
  if (bookmark.content.type === 'link') {
    const parts: string[] = []

    if (bookmark.content.url !== undefined && bookmark.content.url !== '') {
      parts.push(`URL: ${bookmark.content.url}`)
    }
    if (bookmark.title !== null && bookmark.title !== '') {
      parts.push(`Title: ${bookmark.title}`)
    }
    if (bookmark.content.description !== undefined && bookmark.content.description !== '') {
      parts.push(`Description: ${bookmark.content.description}`)
    }
    if (bookmark.content.htmlContent !== undefined && bookmark.content.htmlContent !== '') {
      parts.push(`Content: ${bookmark.content.htmlContent}`)
    }

    return parts.join('\n')
  }

  if (bookmark.content.type === 'text' && bookmark.content.text !== undefined && bookmark.content.text !== '') {
    return bookmark.content.text
  }

  return ''
}

export async function runTaggingForModel(
  bookmark: Bookmark,
  inferenceClient: InferenceClient,
  options: { modelName: string; lang?: string; contextLength?: number },
): Promise<TagInferenceResult> {
  const content = extractBookmarkContent(bookmark)
  if (content === '') {
    return { tags: [] }
  }

  const lang = options.lang ?? 'english'
  const contextLength = options.contextLength ?? 8000

  try {
    const messages = await buildTextTaggingMessages(lang, [], content, contextLength, 'as-generated')
    return await inferTags(inferenceClient, messages, `litekeep:compare:${options.modelName}`)
  } catch (error) {
    throw new Error(`Failed to generate tags: ${error instanceof Error ? error.message : String(error)}`)
  }
}
