import type { ReaderViewAssessment } from './reader-view-assessment'
import { Readability } from '@mozilla/readability'
import { DefuddleClass } from 'defuddle/node'
import DOMPurify from 'dompurify'
import { parseHTML } from 'linkedom'
import { stripNonContentMarkupForDom } from './html-preprocess'
import { assessReaderView, unavailableReaderViewAssessment } from './reader-view-assessment'
import { getSiteAdapters } from './sites'

function attachDocumentUrls(document: Document, url: string, baseUri: string): void {
  Object.defineProperty(document, 'URL', {
    value: url,
    configurable: true,
    writable: true,
  })
  Object.defineProperty(document, 'documentURI', {
    value: url,
    configurable: true,
  })
  Object.defineProperty(document, 'baseURI', {
    value: baseUri,
    configurable: true,
  })
}

function shouldLeaveChildOutsideBody(child: ChildNode, hasBody: boolean): boolean {
  if (child.nodeType === 1 && (child as Element).tagName === 'HEAD') {
    return true
  }
  return hasBody && child.nodeType === 3 && (child.textContent ?? '').trim().length === 0
}

function insertChildInBodyOrder(
  body: Element,
  child: ChildNode,
  firstBodyChild: ChildNode | null,
  seenBody: boolean,
): void {
  if (!seenBody && firstBodyChild !== null) {
    body.insertBefore(child, firstBodyChild)
  } else {
    body.appendChild(child)
  }
}

function ensureHtmlAndBodyContainers(document: Document): void {
  const root = document.documentElement
  if (root === null) {
    return
  }
  const existingContainer = Array.from(root.children).find(el => el.tagName === 'BODY' || el.tagName === 'FRAMESET')
  if (existingContainer !== undefined && existingContainer.tagName !== 'BODY') {
    return
  }
  let body = existingContainer ?? null
  const firstBodyChild = body?.firstChild ?? null
  let seenBody = false
  for (const child of Array.from(root.childNodes)) {
    if (child === body) {
      seenBody = true
      continue
    }
    if (shouldLeaveChildOutsideBody(child, body !== null)) {
      continue
    }
    if (body === null) {
      body = document.createElement('body')
      root.appendChild(body)
    }
    insertChildInBodyOrder(body, child, firstBodyChild, seenBody)
  }
  if (body === null) {
    root.appendChild(document.createElement('body'))
  }
}

function parseSourceDocument(html: string, url: string): Document {
  let { document } = parseHTML(html)
  // linkedom omits synthesized html/body wrappers on fragments, which breaks Defuddle and Readability
  if (document.documentElement?.tagName !== 'HTML') {
    const wrapped = /<body[\s>/]/i.test(html)
      ? `<!doctype html><html>${html}</html>`
      : `<!doctype html><html><head></head><body>${html}</body></html>`
    ;({ document } = parseHTML(wrapped))
  }
  ensureHtmlAndBodyContainers(document)

  if (Reflect.get(document, 'styleSheets') === undefined) {
    Object.defineProperty(document, 'styleSheets', {
      value: [],
      configurable: true,
      writable: true,
    })
  }
  if (document.defaultView !== null && Reflect.get(document.defaultView, 'getComputedStyle') === undefined) {
    Object.defineProperty(document.defaultView, 'getComputedStyle', {
      value: () => ({ display: '' }),
      configurable: true,
      writable: true,
    })
  }

  let baseUri = url
  const baseHref = document.querySelector('base[href]')?.getAttribute('href')
  if (baseHref !== undefined && baseHref !== null && baseHref.length > 0) {
    try {
      baseUri = new URL(baseHref, url).href
    } catch {
      // Keep the page URL when <base href> is invalid
    }
  }
  attachDocumentUrls(document, url, baseUri)
  return document
}

const lazySrcAttrs = [
  'data-src',
  'data-actualsrc',
  'data-srv',
  'data-original',
  'data-lazy',
  'data-lazyload',
  'data-img-src',
  'data-url',
]

function isPlaceholderDataImage(src: string): boolean {
  const placeholderMaxLength = 200
  const normalizedSrc = src.replace(/\s/g, '').toLowerCase()
  return (
    normalizedSrc.length <= placeholderMaxLength &&
    (normalizedSrc.startsWith('data:image/gif') || normalizedSrc.startsWith('data:image/png'))
  )
}

function normalizeLazyLoadImages(document: Document): void {
  const images = document.querySelectorAll('img')
  for (const img of images) {
    const currentSrc = img.getAttribute('src') ?? ''
    const needsSrc = !currentSrc || currentSrc === '#' || isPlaceholderDataImage(currentSrc)
    if (!needsSrc) {
      continue
    }

    for (const attr of lazySrcAttrs) {
      const value = img.getAttribute(attr)
      if (value !== null && value.trim().length > 0 && !value.startsWith('data:')) {
        img.setAttribute('src', value.trim())
        break
      }
    }
  }
}

function createLinkedomPurifier() {
  const { window, document } = parseHTML('<!doctype html><html><head></head><body></body></html>')
  const purify = DOMPurify(window)
  return { document, purify }
}

function runDefuddle(document: Document, url: string): string | null {
  const result = new DefuddleClass(document, {
    url,
    useAsync: false,
    fetch: () => {
      throw new Error('Defuddle attempted a network request')
    },
  }).parse()
  return result.content || null
}

function runReadability(document: Document, url: string): string | null {
  const clone = document.cloneNode(true) as Document
  attachDocumentUrls(clone, url, document.baseURI || url)
  const result = new Readability(clone).parse()
  return typeof result?.content === 'string' ? result.content : null
}

function hasVisibleContent(root: HTMLElement): boolean {
  return !!root.textContent?.trim() || !!root.querySelector('img, picture, video, audio, iframe, svg')
}

export function extractReadableContent(
  htmlContent: string,
  url: string,
  opts?: { alreadyPreprocessed?: boolean },
): {
  readableContent: { content: string } | null
  readerViewAssessment: ReaderViewAssessment
} {
  const domHtml = opts?.alreadyPreprocessed ? htmlContent : stripNonContentMarkupForDom(htmlContent)
  const sourceDocument = parseSourceDocument(domHtml, url)
  const { document: purifyDocument, purify } = createLinkedomPurifier()

  normalizeLazyLoadImages(sourceDocument)
  for (const adapter of getSiteAdapters(url)) {
    adapter.prepareDocument?.(sourceDocument)
  }

  const extractors = [() => runDefuddle(sourceDocument, url), () => runReadability(sourceDocument, url)]

  let purifiedHtml: string | null = null
  for (const extract of extractors) {
    const content = extract()
    if (content === null) {
      continue
    }
    const sanitized = purify.sanitize(content)
    purifyDocument.body.innerHTML = sanitized
    if (hasVisibleContent(purifyDocument.body)) {
      purifiedHtml = sanitized
      break
    }
  }

  if (purifiedHtml === null) {
    return {
      readableContent: null,
      readerViewAssessment: unavailableReaderViewAssessment(),
    }
  }

  return {
    readableContent: { content: purifiedHtml },
    readerViewAssessment: assessReaderView(sourceDocument, purifyDocument, url),
  }
}

export function sanitizeProvidedContent(
  contentHtml: string,
  sourceHtml: string,
  url: string,
  opts?: { alreadyPreprocessed?: boolean },
): {
  readableContent: { content: string }
  readerViewAssessment: ReaderViewAssessment
} {
  const { document: purifyDocument, purify } = createLinkedomPurifier()
  const purifiedHtml = purify.sanitize(contentHtml)
  purifyDocument.body.innerHTML = purifiedHtml
  const domHtml = opts?.alreadyPreprocessed ? sourceHtml : stripNonContentMarkupForDom(sourceHtml)
  const sourceDocument = parseSourceDocument(domHtml, url)
  return {
    readableContent: { content: purifiedHtml },
    readerViewAssessment: assessReaderView(sourceDocument, purifyDocument, url),
  }
}
