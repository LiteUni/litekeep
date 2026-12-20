import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { parseHTML } from 'linkedom'
import { bytesToBase64 } from '../../utils/encoding'
import { readBodyWithLimit, safeFetch } from '../network'
import { normalizeContentType } from './crawler-utils'

const maxInlinedResources = 20
const maxSingleResourceBytes = 2 * 1024 * 1024
const defaultMaxTotalArchiveBytes = 10 * 1024 * 1024
const resourceTimeoutMs = 5_000
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

interface InlineBudget {
  remainingBytes: number
  inlinedCount: number
}

function resolveAbsoluteHttpUrl(rawUrl: string, baseUrl: string): string | null {
  try {
    const resolved = new URL(rawUrl, baseUrl)
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null
    }
    return resolved.toString()
  } catch {
    return null
  }
}

function canInlineMore(budget: InlineBudget): boolean {
  return budget.inlinedCount < maxInlinedResources && budget.remainingBytes > 0
}

async function fetchAsDataUri(
  rawUrl: string,
  baseUrl: string,
  env: LitekeepEnv,
  remainingBytes: number,
  abortSignal: AbortSignal,
): Promise<{ dataUri: string; byteLength: number } | null> {
  const absoluteUrl = resolveAbsoluteHttpUrl(rawUrl, baseUrl)
  if (absoluteUrl === null || remainingBytes <= 0) {
    return null
  }
  try {
    const response = await safeFetch(absoluteUrl, {
      env,
      signal: AbortSignal.any([abortSignal, AbortSignal.timeout(resourceTimeoutMs)]),
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const contentType = normalizeContentType(response.headers.get('content-type'))
    if (contentType === null) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const cap = Math.min(maxSingleResourceBytes, remainingBytes)
    const bytes = await readBodyWithLimit(response, cap)
    return {
      dataUri: `data:${contentType};base64,${bytesToBase64(bytes)}`,
      byteLength: bytes.byteLength,
    }
  } catch {
    return null
  }
}

async function inlineStylesheets(
  document: Document,
  baseUrl: string,
  env: LitekeepEnv,
  abortSignal: AbortSignal,
  budget: InlineBudget,
): Promise<void> {
  for (const link of Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    if (!canInlineMore(budget)) {
      break
    }
    abortSignal.throwIfAborted()
    const href = link.getAttribute('href')
    const absoluteUrl = href !== null && !href.startsWith('data:') ? resolveAbsoluteHttpUrl(href, baseUrl) : null
    if (absoluteUrl === null) {
      continue
    }
    try {
      const response = await safeFetch(absoluteUrl, {
        env,
        signal: AbortSignal.any([abortSignal, AbortSignal.timeout(resourceTimeoutMs)]),
      })
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        continue
      }
      const bytes = await readBodyWithLimit(response, Math.min(maxSingleResourceBytes, budget.remainingBytes))
      const style = document.createElement('style')
      style.textContent = textDecoder.decode(bytes)
      link.replaceWith(style)
      budget.remainingBytes -= bytes.byteLength
      budget.inlinedCount++
    } catch {
      // Leave stylesheet link intact if fetching fails or exceeds the cap
    }
  }
}

async function inlineImages(
  document: Document,
  baseUrl: string,
  env: LitekeepEnv,
  abortSignal: AbortSignal,
  budget: InlineBudget,
): Promise<void> {
  for (const img of Array.from(document.querySelectorAll('img[src]'))) {
    if (!canInlineMore(budget)) {
      break
    }
    abortSignal.throwIfAborted()
    const src = img.getAttribute('src')
    if (src === null || src.startsWith('data:')) {
      continue
    }
    const inlined = await fetchAsDataUri(src, baseUrl, env, budget.remainingBytes, abortSignal)
    if (inlined !== null) {
      img.setAttribute('src', inlined.dataUri)
      img.removeAttribute('srcset')
      budget.remainingBytes -= inlined.byteLength
      budget.inlinedCount++
    }
  }
}

/** Produces a self-contained HTML snapshot by stripping scripts and inlining bounded images and stylesheets as data URIs */
export async function archiveHtmlPage(
  html: string,
  baseUrl: string,
  options: { env: LitekeepEnv; abortSignal: AbortSignal; maxBytes?: number },
): Promise<Uint8Array> {
  const maxTotalBytes =
    options.maxBytes !== undefined && options.maxBytes > 0 ? options.maxBytes : defaultMaxTotalArchiveBytes
  const { document } = parseHTML(html)

  for (const script of Array.from(document.querySelectorAll('script'))) {
    script.remove()
  }

  const budget: InlineBudget = {
    remainingBytes: Math.max(0, maxTotalBytes - textEncoder.encode(html).byteLength),
    inlinedCount: 0,
  }
  await inlineStylesheets(document, baseUrl, options.env, options.abortSignal, budget)
  await inlineImages(document, baseUrl, options.env, options.abortSignal, budget)

  return textEncoder.encode(document.toString())
}
