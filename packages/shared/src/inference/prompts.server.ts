import type { ZTagStyle } from '../schemas/users'
import type { PromptMessages } from './prompts'
import { countTokens, decode, encodeGenerator } from 'gpt-tokenizer'
import {
  buildSummaryMessagesUntruncated,
  constructSummaryPrompt,
  constructTextTaggingMessages,
  constructTextTaggingPrompt,
  preprocessContent,
} from './prompts'

const tokenizerOptions = { disallowedSpecial: new Set<string>() }
const truncateChunkSize = 4096

function countPromptTokens(text: string): number {
  return countTokens(text, tokenizerOptions)
}

function sliceWellFormedChunk(text: string, start: number, targetEnd: number): { slice: string; nextOffset: number } {
  let end = Math.min(text.length, targetEnd)
  if (end < text.length) {
    const lastCodeUnit = text.charCodeAt(end - 1)
    // oxlint-disable-next-line unicorn/number-literal-case -- oxfmt enforces lowercase hex
    if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
      end += 1
    }
  }
  return { slice: text.slice(start, end), nextOffset: end }
}

function appendChunkTokens(slice: string, tokens: number[], maxTokens: number): void {
  for (const chunk of encodeGenerator(slice, tokenizerOptions)) {
    const remaining = maxTokens - tokens.length
    if (remaining <= 0) {
      return
    }
    tokens.push(...(chunk.length > remaining ? chunk.slice(0, remaining) : chunk))
  }
}

function decodeValidPrefix(tokens: number[], consumedText: string): string {
  while (tokens.length > 0) {
    const candidate = decode(tokens)
    if (consumedText.startsWith(candidate)) {
      return candidate
    }
    tokens.pop()
  }
  return ''
}

function truncateContent(content: string, maxTokens: number): string {
  if (maxTokens <= 0 || content.length === 0) {
    return ''
  }
  const tokens: number[] = []
  let offset = 0
  let consumedText = ''
  // Encode bounded slices so huge inputs stop early within the Workers CPU budget
  while (offset < content.length && tokens.length < maxTokens) {
    const { slice, nextOffset } = sliceWellFormedChunk(content, offset, offset + truncateChunkSize)
    offset = nextOffset
    consumedText += slice
    appendChunkTokens(slice, tokens, maxTokens)
  }
  if (offset >= content.length && tokens.length < maxTokens) {
    return content
  }
  return decodeValidPrefix(tokens, consumedText)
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
  const promptSize = countPromptTokens(promptTemplate)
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
  const promptSize = countPromptTokens(template.system) + countPromptTokens(template.user)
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
  const promptSize = countPromptTokens(promptTemplate)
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
  const promptSize = countPromptTokens(template.system) + countPromptTokens(template.user)
  const truncatedContent = truncateContent(normalized, contextLength - promptSize)
  return buildSummaryMessagesUntruncated(lang, customPrompts, truncatedContent)
}
