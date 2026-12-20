import type { Rules } from 'metascraper'

/**
 * Improved Amazon metascraper plugin that fixes image extraction.
 *
 * The default metascraper-amazon package uses `.a-dynamic-image` selector
 * which matches the FIRST element with that class. On amazon.com pages,
 * this is often the Prime logo instead of the product image.
 *
 * This plugin uses more specific selectors to target the actual product
 * image:
 * - #landingImage: The main product image ID
 * - #imgTagWrapperId img: Fallback container for product images
 * - #imageBlock img: Additional fallback for newer Amazon layouts
 *
 * By placing this plugin BEFORE metascraperAmazon() in the plugin chain,
 * we ensure the correct image is extracted while keeping all other Amazon
 * metadata (title, brand, description) from the original plugin.
 */

const PREFIX_STOREFRONT_PATTERNS = [
  /^visiter la boutique\s+(\S.*)$/i,
  /^visita la tienda de\s+(\S.*)$/i,
  /^visita lo store di\s+(\S.*)$/i,
  /^visite a loja\s+(\S.*)$/i,
  /^(?:brand|marke|marque|marca|merk|ブランド)\s*[:：]\s*(\S.*)$/i,
]

const DELIMITED_STOREFRONT_PATTERNS: readonly [RegExp, RegExp][] = [
  [/^visit the\s+/i, /\s+store$/i],
  [/^besuche den\s+/i, /(?:\s|-)+store$/i],
  [/^bezoek de\s+/i, /(?:\s|-)+(?:winkel|store)$/i],
  [/^/, /\s+mağazasını ziyaret edin$/i],
  [/^/, /のストアを表示$/],
]

const PRIMARY_AUTHOR_ROLE_PATTERN = /\((?:author|autor|auteur|autore|著)\)/i

function extractStorefrontName(text: string): string {
  for (const pattern of PREFIX_STOREFRONT_PATTERNS) {
    const match = pattern.exec(text)
    if (match?.[1] !== undefined && match[1].length > 0) {
      return match[1].trim()
    }
  }
  for (const [prefixPattern, suffixPattern] of DELIMITED_STOREFRONT_PATTERNS) {
    if (prefixPattern.test(text) && suffixPattern.test(text)) {
      return text.replace(prefixPattern, '').replace(suffixPattern, '').trim()
    }
  }
  return text
}

function cleanAmazonByline(raw: string): string | undefined {
  let text = raw.replace(/\s+/g, ' ').trim()
  if (text.length === 0) {
    return undefined
  }

  text = extractStorefrontName(text)

  // Book bylines often look like "by Jane Doe (Author) Format: Hardcover"
  text = text
    .replace(/^(?:by|von|par|por|di)\s+/i, '')
    .replace(/\s*\((?:Author|Autor|Auteur|Autore|著)\)[\s\S]*$/i, '')
    .replace(/\s*(?:Format|Formato|形式)\s*[:：][\s\S]*$/i, '')
    .trim()

  return text || undefined
}

function metascraperAmazonImproved() {
  const rules: Rules = {
    // No `test`: the amazon site adapter only loads these rules for Amazon
    // hosts.
    pkgName: 'metascraper-amazon-improved',
    author: ({ htmlDom }) => {
      // Book pages put clean author names inside `#bylineInfo .author` spans
      // (or `.contributorNameID` on older markup), while `#bylineInfo`'s full
      // text includes "(Author) Format: Hardcover". When multiple contributors
      // have explicit role labels (e.g. Author + Translator), prefer primary
      // authors.
      const authorSpans = htmlDom('#bylineInfo .author')
      if (authorSpans.length > 0) {
        const primary: string[] = []
        const all: string[] = []
        authorSpans.each((_, span) => {
          const spanEl = htmlDom(span)
          const name = spanEl.find('a, .contributorNameID').first().text().replace(/\s+/g, ' ').trim()
          if (!name || /^visit amazon/i.test(name) || /^search learn more$/i.test(name)) {
            return
          }
          all.push(name)
          if (PRIMARY_AUTHOR_ROLE_PATTERN.test(spanEl.text())) {
            primary.push(name)
          }
        })
        const picked = primary.length > 0 ? primary : all
        if (picked.length > 0) {
          return [...new Set(picked)].join(', ')
        }
      }

      const contributorLinks = htmlDom('#bylineInfo .contributorNameID, .contributorNameID')
        .map((_, el) => htmlDom(el).text().replace(/\s+/g, ' ').trim())
        .get()
        .filter(name => name.length > 0 && !/^visit amazon/i.test(name) && !/^search learn more$/i.test(name))
      if (contributorLinks.length > 0) {
        return [...new Set(contributorLinks)].join(', ')
      }

      const bylineText = htmlDom('#bylineInfo').first().text() || htmlDom('#brand').first().text()
      return cleanAmazonByline(bylineText)
    },
    image: ({ htmlDom }) => {
      const candidates = [
        htmlDom('#landingImage').attr('data-old-hires'),
        htmlDom('#landingImage').attr('src'),
        htmlDom('#imgTagWrapperId img').attr('data-old-hires'),
        htmlDom('#imgTagWrapperId img').attr('src'),
        htmlDom('#imageBlock img').first().attr('data-old-hires'),
        htmlDom('#imageBlock img').first().attr('src'),
      ]
      return candidates.find((url): url is string => url !== undefined && url.length > 0)
    },
  }

  return rules
}

export default metascraperAmazonImproved
