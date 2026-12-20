import { describe, expect, it } from 'vitest'
import { buildImageTaggingMessages, buildOCRMessages, constructSummaryPrompt } from './prompts'
import { buildSummaryMessages, buildSummaryPrompt, buildTextPrompt, buildTextTaggingMessages } from './prompts.server'

const emptyPrompt = constructSummaryPrompt('english', [], '')

function estimatePromptTokens(text: string): number {
  let ascii = 0
  let nonAscii = 0
  for (const ch of text) {
    const codePoint = ch.codePointAt(0)
    if (codePoint !== undefined && codePoint <= 127) {
      ascii += 1
    } else {
      nonAscii += 1
    }
  }
  return Math.ceil(ascii / 3.5 + nonAscii * 1.5)
}

async function truncate(content: string, budgetTokens: number): Promise<string> {
  const prompt = await buildSummaryPrompt('english', [], content, estimatePromptTokens(emptyPrompt) + budgetTokens)
  expect(prompt.startsWith(emptyPrompt)).toBe(true)
  return prompt.slice(emptyPrompt.length)
}

const englishSample = 'The quick brown fox jumps over the lazy dog, twice a day. '
const chineseSample = '人工智能技术正在改变我们的生活方式和工作习惯'
const thaiSample = 'การเรียนรู้ของเครื่องเป็นสาขาหนึ่งของปัญญาประดิษฐ์'

describe('prompts.server', () => {
  it('returns template with empty content when context budget is exhausted', async () => {
    expect(await buildSummaryPrompt('english', [], englishSample, 1)).toBe(emptyPrompt)
  })

  it('keeps content that fits within the budget', async () => {
    const content = englishSample.repeat(5)
    expect(await truncate(content, 200)).toBe(content)
  })

  it('truncates long English content conservatively to fit the budget', async () => {
    const content = englishSample.repeat(50)
    const kept = await truncate(content, 50)
    expect(content.startsWith(kept)).toBe(true)
    expect(kept.length).toBeGreaterThan(150)
    expect(kept.length).toBeLessThanOrEqual(175)
  })

  it('truncates content of the tagging prompt without cutting the closing tag', async () => {
    const prompt = await buildTextPrompt('english', [], englishSample.repeat(200), 1024, 'as-generated')
    expect(prompt).toContain(englishSample)
    expect(prompt).toContain('</TEXT_CONTENT>')
    expect(estimatePromptTokens(prompt)).toBeLessThanOrEqual(1024 + 1)
  })

  it('collapses runs of 10 or more identical whitespace characters', async () => {
    const prompt = await buildSummaryPrompt('english', [], `hello${' '.repeat(15)}world`, 200)
    expect(prompt.endsWith('hello world')).toBe(true)
  })

  it('never splits UTF-16 surrogate pairs across truncation boundaries', async () => {
    const emojis = '😀𓀀𓁐𓂀'.repeat(40)
    for (let budget = 1; budget <= 40; budget++) {
      const kept = await truncate(emojis, budget)
      expect(emojis.startsWith(kept)).toBe(true)
      expect(kept.isWellFormed()).toBe(true)
      expect(kept).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
      expect(kept).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    }
  })

  it('preserves a leading byte order mark and replacement characters', async () => {
    const content = `\uFEFFhello \uFFFD ${englishSample.repeat(10)}`
    const kept = await truncate(content, 20)
    expect(content.startsWith(kept)).toBe(true)
    expect(kept.startsWith('\uFEFFhello \uFFFD ')).toBe(true)
  })

  it('treats special token strings as literal plain text', async () => {
    const content = 'before <|endoftext|> middle <|endofprompt|> after'
    expect(await truncate(content, 100)).toBe(content)

    const prompt = await buildSummaryPrompt('english', ['<|endoftext|>'], 'content', 512)
    expect(prompt).toContain('- <|endoftext|>')
    expect(prompt).toContain('content')
  })

  it.each([
    ['unpunctuated Chinese', chineseSample.repeat(10_000)],
    ['unspaced Thai', thaiSample.repeat(5_000)],
    ['repeated ASCII', 'a'.repeat(200_000)],
    ['emojis', '😀'.repeat(100_000)],
  ])('truncates large %s input linearly', async (_name, content) => {
    const startMs = globalThis.performance.now()
    const kept = await truncate(content, 4_096)
    const elapsedMs = globalThis.performance.now() - startMs

    expect(content.startsWith(kept)).toBe(true)
    expect(kept.isWellFormed()).toBe(true)
    expect(kept.length).toBeGreaterThan(2_000)
    expect(elapsedMs).toBeLessThan(200)
  })
})

describe('cache-ordered PromptMessages builders', () => {
  it('keeps text tagging system prompt byte-identical across content and potentialRelevantTags', async () => {
    const curated = ['zeta', 'alpha', 'middle']
    const first = await buildTextTaggingMessages(
      'english',
      ['Keep tags concrete'],
      'First article about Cloudflare Workers.',
      1024,
      'lowercase-hyphens',
      curated,
      ['z-hint', 'a-hint'],
    )
    const second = await buildTextTaggingMessages(
      'english',
      ['Keep tags concrete'],
      'Completely different article about SQLite FTS5.',
      1024,
      'lowercase-hyphens',
      ['middle', 'zeta', 'alpha'],
      ['other-tag'],
    )

    expect(first.system).toBe(second.system)
    expect(first.system).toContain('[alpha, middle, zeta]')
    expect(curated).toEqual(['zeta', 'alpha', 'middle'])
    expect(first.system.indexOf('Respond in valid JSON')).toBeLessThan(first.system.indexOf('Output language: english'))
    expect(first.user).toContain('a-hint, z-hint')
    expect(first.user).toContain('<TEXT_CONTENT>\nFirst article about Cloudflare Workers.\n</TEXT_CONTENT>')
    expect(second.user).not.toContain('a-hint')
  })

  it('keeps image tagging system prompt byte-identical across potentialRelevantTags', () => {
    const first = buildImageTaggingMessages('english', [], 'as-generated', ['b', 'a'], ['two', 'one'])
    const second = buildImageTaggingMessages('english', [], 'as-generated', ['a', 'b'], ['three'])

    expect(first.system).toBe(second.system)
    expect(first.system).toContain('[a, b]')
    expect(first.user).toContain('one, two')
    expect(first.user).toContain('Analyze the attached image and return the JSON tags.')
  })

  it('builds cacheable summary and OCR system prompts exceeding 64 estimated tokens', async () => {
    const first = await buildSummaryMessages('english', ['Focus on trade-offs'], 'Content A', 1024)
    const second = await buildSummaryMessages('english', ['Focus on trade-offs'], 'Content B '.repeat(50), 1024)
    const ocr = buildOCRMessages()

    expect(first.system).toBe(second.system)
    expect(first.system.indexOf('ONLY the summary itself')).toBeLessThan(
      first.system.indexOf('Output language: english'),
    )
    expect(first.user).toBe('<CONTENT>\nContent A\n</CONTENT>')
    expect(estimatePromptTokens(first.system)).toBeGreaterThan(64)
    expect(estimatePromptTokens(ocr.system)).toBeGreaterThan(64)
    expect(ocr.user).toBe('Transcribe all legible text from the attached image.')
  })
})
