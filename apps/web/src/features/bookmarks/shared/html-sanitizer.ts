import DOMPurify from 'dompurify'

const forbiddenTags = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'select', 'button']
const forbiddenAttrs = ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus']

function sanitizeHtmlToFragment(html: string): DocumentFragment {
  const clean = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: forbiddenTags,
    FORBID_ATTR: forbiddenAttrs,
  })
  if (!clean) {
    return document.createDocumentFragment()
  }
  for (const anchor of clean.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href') ?? ''
    if (!href.startsWith('#')) {
      anchor.setAttribute('target', '_blank')
      anchor.setAttribute('rel', 'noopener noreferrer')
    }
  }
  for (const image of clean.querySelectorAll('img')) {
    image.setAttribute('loading', 'lazy')
  }
  return clean
}

export function renderSanitizedHtml(container: HTMLElement, html: string): void {
  if (html.length === 0) {
    container.replaceChildren()
    return
  }
  container.replaceChildren(sanitizeHtmlToFragment(html))
}
