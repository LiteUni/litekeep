const EMBEDDED_MEDIA_DATA_URI_PATTERN = /data:(?:audio|video)\/[^"'\s<>)]*/gi

// Scripts kept by `stripHtmlElements`: data scripts (JSON-LD, JSON, math), plus
// the inline data that Defuddle's site extractors read. Those are kept on every
// page, not only on the sites' own hosts, because some of the platforms run on
// custom domains (Substack, Mastodon) and React streaming is used everywhere.
const PRESERVED_SCRIPT_TYPE_PATTERN =
  /(?:^|\s)type\s*=\s*(?:"\s*(?:application\/(?:ld\+)?json(?:\s*|\s*;[^"]*)|math\/[^"]*)"|'\s*(?:application\/(?:ld\+)?json(?:\s*|\s*;[^']*)|math\/[^']*)'|(?:application\/(?:ld\+)?json(?:;\S*)?|math\/\S*)(?=\s|$))/i

// `#initial-state`: Mastodon. `#preloads-json`: Substack.
const PRESERVED_SCRIPT_ID_PATTERN =
  /(?:^|\s)id\s*=\s*(?:"(?:initial-state|preloads-json)"|'(?:initial-state|preloads-json)'|(?:initial-state|preloads-json)(?=\s|$))/i

const SCRIPT_SRC_ATTR_PATTERN = /(?:^|\s)src\s*=/i

const PRESERVED_INLINE_SCRIPT_MARKERS = [
  // React streaming SSR boundaries, which Defuddle swaps in itself.
  '$RC(',
  // YouTube (`ytInitialData`, `ytInitialPlayerResponse`).
  'ytInitial',
  // The New York Times.
  '__preloadedData',
  // Substack.
  '_preloads',
]

// Raw-text elements whose contents are NOT parsed as HTML tags by the HTML
// tokenizer (so `<style>` or `<script>` text inside them must never be stripped).
const RAW_TEXT_SKIP_TAGS = new Set(['textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes'])

const MIN_TRACKED_TAG_LENGTH = 3 // "xmp", "svg"
const MAX_TRACKED_TAG_LENGTH = 9 // "plaintext"

function isAsciiAlpha(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) // A-Z
  )
}

function isAsciiAlphaRange(html: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (!isAsciiAlpha(html.charCodeAt(i))) {
      return false
    }
  }
  return true
}

function isAsciiWhitespace(code: number): boolean {
  return (
    code === 32 || // space
    code === 9 || // \t
    code === 10 || // \n
    code === 12 || // \f
    code === 13 // \r
  )
}

function isTagBoundaryChar(code: number): boolean {
  return code === 62 || code === 47 || isAsciiWhitespace(code)
}

function advanceQuotedAttribute(
  html: string,
  index: number,
  code: number,
): { nextIndex: number; nextState: number } | null {
  if (code === 34 || code === 39) {
    // Skip quoted attribute values with native indexOf so large data-URI attrs scan quickly
    const closeQuote = html.indexOf(code === 34 ? '"' : "'", index + 1)
    return closeQuote === -1 ? null : { nextIndex: closeQuote, nextState: 0 }
  }
  return { nextIndex: index, nextState: 4 }
}

function advanceTagStateInName(code: number): number {
  if (code === 61) return 3
  if (isAsciiWhitespace(code)) return 2
  return code === 47 ? 0 : 1
}

function advanceTagStateAfterName(code: number): number {
  if (code === 61) return 3
  if (code === 47) return 0
  return isAsciiWhitespace(code) ? 2 : 1
}

function advanceTagScanState(
  html: string,
  index: number,
  state: number,
  code: number,
): { nextIndex: number; nextState: number } | null {
  switch (state) {
    case 0:
      return { nextIndex: index, nextState: !isAsciiWhitespace(code) && code !== 47 ? 1 : 0 }
    case 1:
      return { nextIndex: index, nextState: advanceTagStateInName(code) }
    case 2:
      return { nextIndex: index, nextState: advanceTagStateAfterName(code) }
    case 3:
      return isAsciiWhitespace(code) ? { nextIndex: index, nextState: 3 } : advanceQuotedAttribute(html, index, code)
    default:
      return { nextIndex: index, nextState: isAsciiWhitespace(code) ? 0 : 4 }
  }
}

/**
 * Finds the closing `>` of an HTML start tag starting after the tag name,
 * following HTML5 attribute tokenization states:
 * - Only quotes in the before-attribute-value state (after `=`) open a quoted
 *   attribute value (skipped with native `indexOf` for large data URIs).
 * - Quotes inside unquoted attribute values (e.g. `media=x"`) stay in the
 *   unquoted value and still close at the next `>`.
 * Returns -1 if unclosed.
 */
export function findStartTagEnd(html: string, start: number): number {
  const len = html.length
  let state = 0
  for (let i = start; i < len; i++) {
    const code = html.charCodeAt(i)
    if (code === 62) {
      return i
    }
    const next = advanceTagScanState(html, i, state, code)
    if (next === null) {
      return -1
    }
    i = next.nextIndex
    state = next.nextState
  }
  return -1
}

function matchesAsciiLowerTagAt(html: string, offset: number, tagName: string): boolean {
  const nameLen = tagName.length
  const afterName = offset + nameLen
  if (afterName >= html.length || !isTagBoundaryChar(html.charCodeAt(afterName))) {
    return false
  }
  for (let j = 0; j < nameLen; j++) {
    if ((html.charCodeAt(offset + j) | 32) !== tagName.charCodeAt(j)) {
      return false
    }
  }
  return true
}

/**
 * Finds the start and end (exclusive) indices of a matching closing tag
 * `</tagName...>` directly in `html` without allocating a lowercased copy.
 * `tagName` must consist strictly of lowercase ASCII letters (`a-z`).
 * Strictly linear across the document.
 */
export function findCloseTag(
  html: string,
  tagName: string,
  contentStart: number,
): { start: number; end: number } | null {
  const nameLen = tagName.length
  const len = html.length
  let searchFrom = contentStart
  while (searchFrom < len) {
    const idx = html.indexOf('</', searchFrom)
    if (idx === -1) {
      return null
    }
    if (matchesAsciiLowerTagAt(html, idx + 2, tagName)) {
      const gt = html.indexOf('>', idx + 2 + nameLen)
      return gt === -1 ? null : { start: idx, end: gt + 1 }
    }
    searchFrom = idx + 2
  }
  return null
}

function isHtmlCommentStart(html: string, lt: number): boolean {
  return (
    lt + 3 < html.length &&
    html.charCodeAt(lt + 1) === 33 &&
    html.charCodeAt(lt + 2) === 45 &&
    html.charCodeAt(lt + 3) === 45
  )
}

interface ScriptScanState {
  escaped: boolean
  doubleEscaped: boolean
  pos: number
  nextCommentEnd: number
}

function advanceScriptScanStep(
  html: string,
  len: number,
  scan: ScriptScanState,
): { start: number; end: number } | null {
  const nextLt = html.indexOf('<', scan.pos)
  if (scan.escaped && scan.nextCommentEnd !== -1 && scan.nextCommentEnd < scan.pos) {
    scan.nextCommentEnd = html.indexOf('-->', scan.pos)
  }

  if (scan.escaped && scan.nextCommentEnd !== -1 && (nextLt === -1 || scan.nextCommentEnd < nextLt)) {
    scan.escaped = false
    scan.doubleEscaped = false
    scan.pos = scan.nextCommentEnd + 3
    return null
  }
  if (nextLt === -1) {
    scan.pos = len
    return null
  }

  if (!scan.escaped && isHtmlCommentStart(html, nextLt)) {
    scan.escaped = true
    scan.pos = nextLt + 4
    return null
  }

  if (scan.escaped && !scan.doubleEscaped && matchesAsciiLowerTagAt(html, nextLt + 1, 'script')) {
    scan.doubleEscaped = true
    scan.pos = nextLt + 7
    return null
  }

  if (nextLt + 1 < len && html.charCodeAt(nextLt + 1) === 47 && matchesAsciiLowerTagAt(html, nextLt + 2, 'script')) {
    if (scan.doubleEscaped) {
      scan.doubleEscaped = false
      scan.pos = nextLt + 8
      return null
    }
    const gt = html.indexOf('>', nextLt + 8)
    scan.pos = len
    return gt === -1 ? null : { start: nextLt, end: gt + 1 }
  }

  scan.pos = nextLt + 1
  return null
}

/**
 * Finds the closing `</script>` tag while respecting the HTML5 script-data
 * escaped and double-escaped states (so `<!--<script>...</script>` inside a
 * preserved script doesn't prematurely end the element). Uses the fast
 * `findCloseTag` path whenever no `<!--` precedes the first `</script>`.
 */
function findScriptCloseTag(html: string, contentStart: number): { start: number; end: number } | null {
  const firstClose = findCloseTag(html, 'script', contentStart)
  if (!firstClose) {
    return null
  }
  const relComment = html.slice(contentStart, firstClose.start).indexOf('<!--')
  if (relComment === -1) {
    return firstClose
  }
  const firstComment = contentStart + relComment

  const len = html.length
  const scan: ScriptScanState = {
    escaped: false,
    doubleEscaped: false,
    pos: firstComment,
    nextCommentEnd: html.indexOf('-->', firstComment + 4),
  }

  while (scan.pos < len) {
    const matched = advanceScriptScanStep(html, len, scan)
    if (matched !== null) {
      return matched
    }
  }
  return null
}

function shouldKeepScript(attrs: string, body: string): boolean {
  if (PRESERVED_SCRIPT_TYPE_PATTERN.test(attrs) || PRESERVED_SCRIPT_ID_PATTERN.test(attrs)) {
    return true
  }
  if (SCRIPT_SRC_ATTR_PATTERN.test(attrs)) {
    return false
  }
  return PRESERVED_INLINE_SCRIPT_MARKERS.some(marker => body.includes(marker))
}

function shouldStripTag(
  tagName: string,
  attrs: string,
  body: string,
  opts: { stripStyles: boolean; stripNonDataScripts: boolean },
): boolean {
  if (tagName === 'style') {
    return opts.stripStyles
  }
  return tagName === 'script' && opts.stripNonDataScripts && !shouldKeepScript(attrs, body)
}

function advanceClosingTag(
  html: string,
  lt: number,
  state: { foreignDepth: number; inSelect: boolean },
): number | null {
  let closeNameEnd = lt + 3
  while (closeNameEnd < html.length && !isTagBoundaryChar(html.charCodeAt(closeNameEnd))) {
    closeNameEnd++
  }
  if (state.foreignDepth > 0 || state.inSelect) {
    const closeNameLen = closeNameEnd - (lt + 2)
    if (
      (closeNameLen === 3 || closeNameLen === 4 || closeNameLen === 6) &&
      isAsciiAlphaRange(html, lt + 2, closeNameEnd)
    ) {
      const closeName = html.slice(lt + 2, closeNameEnd).toLowerCase()
      if (state.foreignDepth > 0 && (closeName === 'svg' || closeName === 'math')) {
        state.foreignDepth--
      } else if (state.foreignDepth === 0 && closeName === 'select') {
        state.inSelect = false
      }
    }
  }
  const closeEnd = html.indexOf('>', closeNameEnd)
  return closeEnd === -1 ? null : closeEnd + 1
}

function readOpeningTagName(html: string, lt: number): { nameEnd: number; tagName: string | null } {
  let nameEnd = lt + 2
  while (nameEnd < html.length && !isTagBoundaryChar(html.charCodeAt(nameEnd))) {
    nameEnd++
  }
  const nameLen = nameEnd - (lt + 1)
  if (
    nameLen < MIN_TRACKED_TAG_LENGTH ||
    nameLen > MAX_TRACKED_TAG_LENGTH ||
    !isAsciiAlphaRange(html, lt + 1, nameEnd)
  ) {
    return { nameEnd, tagName: null }
  }
  return { nameEnd, tagName: html.slice(lt + 1, nameEnd).toLowerCase() }
}

function processRawElement(
  html: string,
  lt: number,
  nameEnd: number,
  startTagEnd: number,
  tagName: string,
  foreignDepth: number,
  opts: { stripStyles: boolean; stripNonDataScripts: boolean },
  out: string[],
  copyFrom: number,
): { nextPos: number; nextCopyFrom: number } | null {
  const isSelfClosing = html.charCodeAt(startTagEnd - 1) === 47
  if (foreignDepth > 0 && isSelfClosing) {
    const attrs = html.slice(nameEnd, startTagEnd - 1)
    let nextCopyFrom = copyFrom
    if (shouldStripTag(tagName, attrs, '', opts)) {
      if (lt > copyFrom) {
        out.push(html.slice(copyFrom, lt))
      }
      nextCopyFrom = startTagEnd + 1
    }
    return { nextPos: startTagEnd + 1, nextCopyFrom }
  }

  const contentStart = startTagEnd + 1
  const closeTag =
    tagName === 'script' ? findScriptCloseTag(html, contentStart) : findCloseTag(html, tagName, contentStart)
  if (!closeTag) {
    return null
  }

  const attrs = html.slice(nameEnd, startTagEnd)
  const body = html.slice(contentStart, closeTag.start)
  let nextCopyFrom = copyFrom
  if (shouldStripTag(tagName, attrs, body, opts)) {
    if (lt > copyFrom) {
      out.push(html.slice(copyFrom, lt))
    }
    nextCopyFrom = closeTag.end
  }
  return { nextPos: closeTag.end, nextCopyFrom }
}

function skipNonElementToken(
  html: string,
  lt: number,
  len: number,
  state: { foreignDepth: number; inSelect: boolean },
): number | null | undefined {
  if (isHtmlCommentStart(html, lt)) {
    const commentEnd = html.indexOf('-->', lt + 4)
    return commentEnd === -1 ? null : commentEnd + 3
  }
  if (lt + 8 < len && html.startsWith('<![CDATA[', lt)) {
    const cdataEnd = html.indexOf(']]>', lt + 9)
    return cdataEnd === -1 ? null : cdataEnd + 3
  }
  if (lt + 2 < len && html.charCodeAt(lt + 1) === 47 && isAsciiAlpha(html.charCodeAt(lt + 2))) {
    return advanceClosingTag(html, lt, state)
  }
  if (lt + 1 >= len || !isAsciiAlpha(html.charCodeAt(lt + 1))) {
    return lt + 1
  }
  return undefined
}

function stepOpeningElement(
  html: string,
  lt: number,
  state: { foreignDepth: number; inSelect: boolean },
  opts: { stripStyles: boolean; stripNonDataScripts: boolean },
  out: string[],
  copyFrom: number,
): { nextPos: number | null; nextCopyFrom: number } {
  const { nameEnd, tagName } = readOpeningTagName(html, lt)
  const startTagEnd = findStartTagEnd(html, nameEnd)
  if (startTagEnd === -1 || tagName === 'plaintext') {
    return { nextPos: null, nextCopyFrom: copyFrom }
  }
  if (tagName === null) {
    return { nextPos: startTagEnd + 1, nextCopyFrom: copyFrom }
  }

  const isSelfClosing = html.charCodeAt(startTagEnd - 1) === 47
  if (tagName === 'svg' || tagName === 'math') {
    if (!isSelfClosing) state.foreignDepth++
    return { nextPos: startTagEnd + 1, nextCopyFrom: copyFrom }
  }
  if (state.foreignDepth === 0 && tagName === 'select') {
    state.inSelect = !state.inSelect
    return { nextPos: startTagEnd + 1, nextCopyFrom: copyFrom }
  }
  if (
    state.inSelect &&
    state.foreignDepth === 0 &&
    (tagName === 'input' || tagName === 'keygen' || tagName === 'textarea')
  ) {
    state.inSelect = false
  }

  const isTrackedRaw = tagName === 'style' || tagName === 'script' || RAW_TEXT_SKIP_TAGS.has(tagName)
  if ((tagName === 'style' && state.inSelect && state.foreignDepth === 0) || !isTrackedRaw) {
    return { nextPos: startTagEnd + 1, nextCopyFrom: copyFrom }
  }

  const processed = processRawElement(html, lt, nameEnd, startTagEnd, tagName, state.foreignDepth, opts, out, copyFrom)
  return processed === null ? { nextPos: null, nextCopyFrom: copyFrom } : processed
}

/**
 * Linear-time, HTML-tokenizer-aware stripper for `<style>` and non-data
 * `<script>` elements.
 *
 * Unlike regexes, this respects HTML comments, quoted attribute values, and
 * raw-text elements (`<script>`, `<style>`, `<textarea>`, `<title>`, etc.), so:
 * - Literal `<style>...</style>` or `"<style>...<\/style>"` inside a `<script>`
 *   string is never misread as a real `<style>` element.
 * - Unclosed opening tags stop stripping immediately instead of backtracking
 *   quadratically.
 */
function stripHtmlElements(html: string, opts: { stripStyles: boolean; stripNonDataScripts: boolean }): string {
  if (!opts.stripStyles && !opts.stripNonDataScripts) {
    return html
  }
  const len = html.length
  if (len === 0) {
    return html
  }

  const out: string[] = []
  let copyFrom = 0
  let pos = 0
  const state = { foreignDepth: 0, inSelect: false }

  while (pos < len) {
    const lt = html.indexOf('<', pos)
    if (lt === -1) {
      break
    }

    const skipped = skipNonElementToken(html, lt, len, state)
    if (skipped !== undefined) {
      if (skipped === null) break
      pos = skipped
      continue
    }

    const stepped = stepOpeningElement(html, lt, state, opts, out, copyFrom)
    if (stepped.nextPos === null) {
      break
    }
    pos = stepped.nextPos
    copyFrom = stepped.nextCopyFrom
  }

  if (copyFrom === 0) {
    return html
  }
  if (copyFrom < len) {
    out.push(html.slice(copyFrom))
  }
  return out.join('')
}

/**
 * Prepares an in-memory copy of HTML for metadata and content extraction:
 * - Replaces embedded `data:audio/` and `data:video/` URIs (from full-page
 *   archives) to avoid DOM memory amplification.
 * - Strips `<style>` blocks (including the adblocker's cosmetic filter sheet)
 *   and non-data `<script>` blocks, while preserving JSON-LD, JSON data, math,
 *   and site-extractor scripts needed by metascraper and Defuddle.
 *
 * The original HTML file on disk remains untouched for full-page archival.
 */
export function preprocessHtmlForMetadata(htmlContent: string): {
  htmlContent: string
  replacedBytes: number
  replacementCount: number
} {
  let replacedBytes = 0
  let replacementCount = 0
  const withoutMedia = htmlContent.replace(EMBEDDED_MEDIA_DATA_URI_PATTERN, dataUri => {
    replacedBytes += dataUri.length
    replacementCount += 1
    return 'about:blank'
  })

  return {
    htmlContent: stripHtmlElements(withoutMedia, {
      stripStyles: true,
      stripNonDataScripts: true,
    }),
    replacedBytes,
    replacementCount,
  }
}

/**
 * Strips `<style>` blocks and non-data `<script>` blocks before constructing a
 * JSDOM tree.
 *
 * Neither Defuddle (in Node.js, where `CSSMediaRule` is undefined and computed
 * styles are skipped), Readability, nor `assessReaderView` execute scripts or
 * read stylesheets. Keeping JSON-LD, JSON data scripts (e.g. Threads replies),
 * math scripts, and known site-extractor inline data (`$RC(`, `ytInitial*`,
 * `__preloadedData`, `_preloads`, `#initial-state`, `#preloads-json`) cuts
 * JSDOM parsing time roughly in half while preserving all extractor inputs.
 */
export function stripNonContentMarkupForDom(htmlContent: string): string {
  return stripHtmlElements(htmlContent, {
    stripStyles: true,
    stripNonDataScripts: true,
  })
}
