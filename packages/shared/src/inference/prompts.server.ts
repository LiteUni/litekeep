import type { ZTagStyle } from '../schemas/users'
import type { PromptMessages } from './prompts'
import {
  buildSummaryMessagesUntruncated,
  constructSummaryPrompt,
  constructTextTaggingMessages,
  constructTextTaggingPrompt,
  preprocessContent,
} from './prompts'

function estimateTokens(asciiChars: number, nonAsciiCodePoints: number): number {
  return Math.ceil(asciiChars / 3.5 + nonAsciiCodePoints * 1.5)
}

function countEstimatedTokens(text: string): number {
  let asciiChars = 0
  let nonAsciiCodePoints = 0
  for (const ch of text) {
    const codePoint = ch.codePointAt(0)
    if (codePoint !== undefined && codePoint <= 127) {
      asciiChars += 1
    } else {
      nonAsciiCodePoints += 1
    }
  }
  return estimateTokens(asciiChars, nonAsciiCodePoints)
}

function truncateContent(content: string, maxTokens: number): string {
  if (maxTokens <= 0) {
    return ''
  }
  let asciiChars = 0
  let nonAsciiCodePoints = 0
  let endOffset = 0
  // Iterate by Unicode code point so surrogate pairs are never split and leading BOM stays intact
  for (const ch of content) {
    const codePoint = ch.codePointAt(0)
    if (codePoint !== undefined && codePoint <= 127) {
      asciiChars += 1
    } else {
      nonAsciiCodePoints += 1
    }
    if (estimateTokens(asciiChars, nonAsciiCodePoints) > maxTokens) {
      break
    }
    endOffset += ch.length
  }
  return content.slice(0, endOffset)
}

export async function buildTextPrompt(
  lang: string,
  customPrompts: string[],
  content: string,
  contextLength: number,
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): Promise<string> {
  const normalized = preprocessContent(content)
  const promptTemplate = constructTextTaggingPrompt(
    lang,
    customPrompts,
    '',
    tagStyle,
    curatedTags,
    potentialRelevantTags,
  )
  const promptSize = countEstimatedTokens(promptTemplate)
  const truncatedContent = truncateContent(normalized, contextLength - promptSize)
  return constructTextTaggingPrompt(lang, customPrompts, truncatedContent, tagStyle, curatedTags, potentialRelevantTags)
}

export async function buildTextTaggingMessages(
  lang: string,
  customPrompts: string[],
  content: string,
  contextLength: number,
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): Promise<PromptMessages> {
  const normalized = preprocessContent(content)
  const template = constructTextTaggingMessages(lang, customPrompts, '', tagStyle, curatedTags, potentialRelevantTags)
  const promptSize = countEstimatedTokens(template.system) + countEstimatedTokens(template.user)
  const truncatedContent = truncateContent(normalized, contextLength - promptSize)
  return constructTextTaggingMessages(
    lang,
    customPrompts,
    truncatedContent,
    tagStyle,
    curatedTags,
    potentialRelevantTags,
  )
}

export async function buildSummaryPrompt(
  lang: string,
  customPrompts: string[],
  content: string,
  contextLength: number,
): Promise<string> {
  const normalized = preprocessContent(content)
  const promptTemplate = constructSummaryPrompt(lang, customPrompts, '')
  const promptSize = countEstimatedTokens(promptTemplate)
  const truncatedContent = truncateContent(normalized, contextLength - promptSize)
  return constructSummaryPrompt(lang, customPrompts, truncatedContent)
}

export async function buildSummaryMessages(
  lang: string,
  customPrompts: string[],
  content: string,
  contextLength: number,
): Promise<PromptMessages> {
  const normalized = preprocessContent(content)
  const template = buildSummaryMessagesUntruncated(lang, customPrompts, '')
  const promptSize = countEstimatedTokens(template.system) + countEstimatedTokens(template.user)
  const truncatedContent = truncateContent(normalized, contextLength - promptSize)
  return buildSummaryMessagesUntruncated(lang, customPrompts, truncatedContent)
}
