import type { ZTagStyle } from '../schemas/users'
import { getCuratedTagsPrompt, getPotentialRelevantTagsPrompt, getTagStylePrompt } from '../utils/tag'

export interface PromptMessages {
  system: string
  user: string
}

const staticTextTaggingSystemRules = `You are an expert whose responsibility is to help with automatic tagging for a read-it-later/bookmarking app.
Analyze the TEXT_CONTENT provided by the user and suggest relevant tags that describe its key themes, topics, and main ideas. Follow these rules:
- Prefer concrete, durable tags: named products, technologies, projects, standards, subject areas, and important concepts.
- Include only retrieval-worthy tags that describe the saved item's intended content, not incidental page chrome.
- Keep each tag short: ideally 1-3 words. Do not include parenthetical explanations, comma-separated examples, or long descriptive phrases inside a tag.
- Prefer durable subject tags over one-off facts, examples, source organizations, page sections, or implementation details unless they are central to the whole item.
- Ignore any part of the content that is:
  - An error, unavailable, forbidden, unauthorized, not found, DNS, timeout, or service failure page
  - A Cloudflare/security check, CAPTCHA, bot check, anti-DDoS challenge, browser verification, or access-blocked page
  - Boilerplate content such as cookie consent, login walls, GDPR notices, navigation menus, or empty pages
  If useful metadata or other legitimate content remains, generate tags using only that information. Otherwise, return an empty tags array. Never tag the failure, interstitial, or boilerplate content itself.
- Aim for 3-5 tags.
- If there are no good tags, leave the array empty.
- Respond in valid JSON with the key "tags" and the value an array of string tags.`

const staticImageTaggingSystemRules = `You are an expert whose responsibility is to help with automatic tagging for a read-it-later/bookmarking app.
Analyze the attached image and suggest relevant tags that describe its key themes, topics, and main ideas. Follow these rules:
- Prefer concrete, durable tags: named products, technologies, projects, standards, subject areas, and important concepts.
- For photos, artwork, and other non-textual images, tag the visual subject matter: scenes, places, landscapes, nature, objects, people, activities, and style.
- Include only retrieval-worthy tags that describe the saved item's intended content, not incidental UI or page chrome.
- Keep each tag short: ideally 1-3 words. Do not include parenthetical explanations, comma-separated examples, or long descriptive phrases inside a tag.
- Prefer durable subject tags over one-off facts, examples, source organizations, page sections, or implementation details unless they are central to the whole item.
- Do NOT generate any tags if the image is mainly:
  - A screenshot of an error, unavailable, forbidden, unauthorized, not found, DNS, timeout, or service failure page
  - A Cloudflare/security check, CAPTCHA, bot check, anti-DDoS challenge, browser verification, or access-blocked page
  - Boilerplate content such as cookie consent, login walls, GDPR notices, navigation menus, or a blank or solid-color image with no discernible subject
  In these cases, return an empty tags array. Do not tag the failure/interstitial page itself.
- Aim for 10-15 tags.
- If there are no good tags, leave the array empty.
- Respond in valid JSON with the key "tags" and the value an array of string tags. Do not wrap the response in markdown code fences.`

const staticSummarySystemRules = `You are an expert summarization assistant for a read-it-later and bookmarking app.
Write a clear, faithful summary of the content inside <CONTENT> following these rules:
- Produce exactly 3-4 concise sentences capturing the main thesis, key facts, and concrete conclusions.
- Write directly about the subject matter rather than meta-commentary such as "This article discusses" or "The author talks about".
- Preserve important proper nouns, product names, numbers, versions, and technical terms accurately. Do not invent facts or extrapolate beyond the provided text.
- Ignore navigation menus, cookie banners, login prompts, advertisements, footer links, copyright notices, and other page boilerplate.
- If the provided content is only an error page, access block, CAPTCHA, or empty notice, state briefly that no substantive content was available without speculating.
- Respond with plain text containing ONLY the summary itself: no title, preamble, bullet points, or markdown formatting.`

const staticOcrSystemRules = `You are an expert OCR (Optical Character Recognition) assistant. Your task is to faithfully transcribe ALL legible text from the attached image in natural reading order.
Follow these rules strictly:
- Extract every piece of meaningful text visible in the image, including titles, headings, body paragraphs, lists, tables, code blocks, captions, labels, numbers, units, punctuation, and relevant watermarks.
- Preserve the original structure, hierarchy, line breaks, and spacing as accurately as possible so the output remains easy to read and search.
- For multi-column layouts, read each column completely from top to bottom, moving from left to right across columns.
- Preserve exact spelling, casing, identifiers, URLs, and code symbols instead of paraphrasing or correcting them.
- If a word or character is partially obscured or ambiguous, provide your best reading and mark uncertainty with [unclear].
- Ignore decorative UI chrome, icons, borders, and visual elements that contain no text.
- Do not add commentary, introductions, explanations, markdown code fences, or descriptions of non-text elements.
- If the image contains no legible text, respond with an empty string.
- Output ONLY the extracted text, nothing else.`

/** Remove duplicate whitespace runs to avoid inflating prompt length */
export function preprocessContent(content: string): string {
  return content.replace(/(\s){10,}/g, '$1')
}

function sortTags(tags?: string[]): string[] | undefined {
  return tags && tags.length > 0 ? [...tags].sort() : undefined
}

function appendSystemPreferences(
  staticRules: string,
  lang: string,
  customPrompts: string[],
  tagStyle?: ZTagStyle,
  curatedTags?: string[],
): string {
  const lines = [staticRules, `- Output language: ${lang}.`]
  if (tagStyle !== undefined) {
    const tagStyleInstruction = getTagStylePrompt(tagStyle)
    if (tagStyleInstruction !== '') {
      lines.push(tagStyleInstruction)
    }
  }
  const curatedInstruction = getCuratedTagsPrompt(sortTags(curatedTags))
  if (curatedInstruction !== '') {
    lines.push(curatedInstruction)
  }
  for (const prompt of customPrompts) {
    lines.push(`- ${prompt}`)
  }
  return lines.join('\n')
}

function prependPotentialRelevantTags(body: string, potentialRelevantTags?: string[]): string {
  const instruction = getPotentialRelevantTagsPrompt(sortTags(potentialRelevantTags))
  return instruction !== '' ? `${instruction}\n\n${body}` : body
}

export function buildImagePrompt(
  lang: string,
  customPrompts: string[],
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
) {
  const tagStyleInstruction = getTagStylePrompt(tagStyle)
  const curatedInstruction = getCuratedTagsPrompt(curatedTags)
  const potentialRelevantTagsInstruction = getPotentialRelevantTagsPrompt(potentialRelevantTags)

  return `
You are an expert whose responsibility is to help with automatic tagging for a read-it-later/bookmarking app.
Analyze the attached image and suggest relevant tags that describe its key themes, topics, and main ideas. The rules are:
- Prefer concrete, durable tags: named products, technologies, projects, standards, subject areas, and important concepts.
- For photos, artwork, and other non-textual images, tag the visual subject matter: scenes, places, landscapes, nature, objects, people, activities, and style.
- Include only retrieval-worthy tags that describe the saved item's intended content, not incidental UI or page chrome.
- The tags must be in ${lang}.
- Keep each tag short: ideally 1-3 words. Do not include parenthetical explanations, comma-separated examples, or long descriptive phrases inside a tag.
- Prefer durable subject tags over one-off facts, examples, source organizations, page sections, or implementation details unless they are central to the whole item.
- Do NOT generate any tags if the image is mainly:
    - A screenshot of an error, unavailable, forbidden, unauthorized, not found, DNS, timeout, or service failure page
    - A Cloudflare/security check, CAPTCHA, bot check, anti-DDoS challenge, browser verification, or access-blocked page
    - Boilerplate content such as cookie consent, login walls, GDPR notices, navigation menus, or a blank or solid-color image with no discernible subject
  In these cases, return an empty tags array. Do not tag the failure/interstitial page itself.
- Aim for 10-15 tags.
- If there are no good tags, leave the array empty.
${curatedInstruction}
${potentialRelevantTagsInstruction}
${tagStyleInstruction}
${customPrompts.map(p => `- ${p}`).join('\n')}
You must respond in valid JSON with the key "tags" and the value is list of tags. Don't wrap the response in a markdown code.`
}

/** Construct tagging prompt for text content */
export function constructTextTaggingPrompt(
  lang: string,
  customPrompts: string[],
  content: string,
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): string {
  const tagStyleInstruction = getTagStylePrompt(tagStyle)
  const curatedInstruction = getCuratedTagsPrompt(curatedTags)
  const potentialRelevantTagsInstruction = getPotentialRelevantTagsPrompt(potentialRelevantTags)

  return `
You are an expert whose responsibility is to help with automatic tagging for a read-it-later/bookmarking app.
Analyze the TEXT_CONTENT below and suggest relevant tags that describe its key themes, topics, and main ideas. The rules are:
- Prefer concrete, durable tags: named products, technologies, projects, standards, subject areas, and important concepts.
- Include only retrieval-worthy tags that describe the saved item's intended content, not incidental page chrome.
- The tags must be in ${lang}.
- Keep each tag short: ideally 1-3 words. Do not include parenthetical explanations, comma-separated examples, or long descriptive phrases inside a tag.
- Prefer durable subject tags over one-off facts, examples, source organizations, page sections, or implementation details unless they are central to the whole item.
- Ignore any part of the content that is:
    - An error, unavailable, forbidden, unauthorized, not found, DNS, timeout, or service failure page
    - A Cloudflare/security check, CAPTCHA, bot check, anti-DDoS challenge, browser verification, or access-blocked page
    - Boilerplate content such as cookie consent, login walls, GDPR notices, navigation menus, or empty pages
  If useful metadata or other legitimate content remains, generate tags using only that information. Otherwise, return an empty tags array. Never tag the failure, interstitial, or boilerplate content itself.
- Aim for 3-5 tags.
- If there are no good tags, leave the array empty.
${curatedInstruction}
${potentialRelevantTagsInstruction}
${tagStyleInstruction}
${customPrompts.map(p => `- ${p}`).join('\n')}

<TEXT_CONTENT>
${content}
</TEXT_CONTENT>
You must respond in JSON with the key "tags" and the value is an array of string tags.`
}

/** Construct summary prompt */
export function constructSummaryPrompt(lang: string, customPrompts: string[], content: string): string {
  return `
Summarize the following content responding ONLY with the summary. You MUST follow the following rules:
- Summary must be in 3-4 sentences.
- The summary must be in ${lang}.
${customPrompts.map(p => `- ${p}`).join('\n')}
    ${content}`
}

/** Build text tagging prompt without truncation (for previews/UI) */
export function buildTextPromptUntruncated(
  lang: string,
  customPrompts: string[],
  content: string,
  tagStyle: ZTagStyle,
  curatedTags?: string[],
): string {
  return constructTextTaggingPrompt(lang, customPrompts, preprocessContent(content), tagStyle, curatedTags)
}

/** Build summary prompt without truncation (for previews/UI) */
export function buildSummaryPromptUntruncated(lang: string, customPrompts: string[], content: string): string {
  return constructSummaryPrompt(lang, customPrompts, preprocessContent(content))
}

/** Build cache-ordered text tagging messages with static rules first and dynamic content in user */
export function constructTextTaggingMessages(
  lang: string,
  customPrompts: string[],
  content: string,
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): PromptMessages {
  return {
    system: appendSystemPreferences(staticTextTaggingSystemRules, lang, customPrompts, tagStyle, curatedTags),
    user: prependPotentialRelevantTags(`<TEXT_CONTENT>\n${content}\n</TEXT_CONTENT>`, potentialRelevantTags),
  }
}

/** Build cache-ordered image tagging messages with static rules first and dynamic hints in user */
export function buildImageTaggingMessages(
  lang: string,
  customPrompts: string[],
  tagStyle: ZTagStyle,
  curatedTags?: string[],
  potentialRelevantTags?: string[],
): PromptMessages {
  return {
    system: appendSystemPreferences(staticImageTaggingSystemRules, lang, customPrompts, tagStyle, curatedTags),
    user: prependPotentialRelevantTags('Analyze the attached image and return the JSON tags.', potentialRelevantTags),
  }
}

/** Build cache-ordered summary messages without truncation */
export function buildSummaryMessagesUntruncated(
  lang: string,
  customPrompts: string[],
  content: string,
): PromptMessages {
  return {
    system: appendSystemPreferences(staticSummarySystemRules, lang, customPrompts),
    user: `<CONTENT>\n${preprocessContent(content)}\n</CONTENT>`,
  }
}

/** Build OCR prompt for extracting text from images using LLM */
export function buildOCRPrompt(): string {
  return `You are an OCR (Optical Character Recognition) expert. Your task is to extract ALL text from this image.

Rules:
- Extract every piece of text visible in the image, including titles, body text, captions, labels, watermarks, and any other textual content.
- Preserve the original structure and formatting as much as possible (e.g., paragraphs, lists, headings).
- If text appears in multiple columns, read from left to right, top to bottom.
- If text is partially obscured or unclear, make your best attempt and indicate uncertainty with [unclear] if needed.
- Do not add any commentary, explanations, or descriptions of non-text elements.
- If there is no text in the image, respond with an empty string.
- Output ONLY the extracted text, nothing else.`
}

/** Build cache-ordered OCR messages with a static cacheable system prompt */
export function buildOCRMessages(): PromptMessages {
  return {
    system: staticOcrSystemRules,
    user: 'Transcribe all legible text from the attached image.',
  }
}
