import type { Matcher } from '../schemas/search'
import type { Token, TokenPosition } from 'typescript-parsec'
import { alt, alt_sc, apply, kleft, kmid, kright, lrec_sc, opt, rule, seq, str, tok } from 'typescript-parsec'
import { BookmarkTypes, isBookmarkSource } from '../constants'
import { parseRelativeDate } from '../utils/relative-date-utils'

const TokenType = {
  And: 'AND',
  Or: 'OR',

  Qualifier: 'QUALIFIER',
  Ident: 'IDENT',
  StringLiteral: 'STRING_LITERAL',

  LParen: 'LPAREN',
  RParen: 'RPAREN',
  Space: 'SPACE',
  Hash: 'HASH',
  Minus: 'MINUS',
  Exclamation: 'EXCLAMATION',
} as const
type TokenKind = (typeof TokenType)[keyof typeof TokenType]

const lexerRules: [RegExp, TokenKind][] = [
  // Only whole words are operators, so "android" or "oregon" stay plain text.
  [/^\s+and(?=\s|$)/i, TokenType.And],
  [/^\s+or(?=\s|$)/i, TokenType.Or],

  [/^#/, TokenType.Hash],
  [/^(is|has|url|list|after|before|age|feed|title|tag|source):/, TokenType.Qualifier],

  [/^"([^"]+)"/, TokenType.StringLiteral],

  [/^\(/, TokenType.LParen],
  [/^\)/, TokenType.RParen],
  [/^\s+/, TokenType.Space],
  [/^-/, TokenType.Minus],
  [/^!/, TokenType.Exclamation],

  // This needs to be last as it matches a lot of stuff
  [/^[^ )(]+/, TokenType.Ident],
] as const

class LexerToken implements Token<TokenKind> {
  private readonly input: string
  public kind: TokenKind
  public text: string
  public pos: TokenPosition

  private constructor(input: string, kind: TokenKind, text: string, pos: TokenPosition) {
    this.input = input
    this.kind = kind
    this.text = text
    this.pos = pos
  }

  public static from(input: string): Token<TokenKind> | undefined {
    const tok = new LexerToken(input, /* Doesn't matter */ TokenType.Ident, '', {
      index: 0,
      rowBegin: 1,
      rowEnd: 1,
      columnBegin: 0,
      columnEnd: 0,
    })
    return tok.next
  }

  public get next(): Token<TokenKind> | undefined {
    if (!this.input.length) {
      return undefined
    }

    for (const [regex, tokenType] of lexerRules) {
      const matchRes = regex.exec(this.input)
      if (!matchRes) {
        continue
      }
      const match = matchRes[0]
      return new LexerToken(this.input.slice(match.length), tokenType, match, {
        index: this.pos.index + match.length,
        columnBegin: this.pos.index + 1,
        columnEnd: this.pos.index + 1 + match.length,
        // Our strings are always only one line
        rowBegin: 1,
        rowEnd: 1,
      })
    }
    // No match
    throw new Error(`Failed to tokenize the token at position ${this.pos.index}: ${this.input[0]}`)
  }
}

export interface TextAndMatcher {
  text: string
  matcher?: Matcher
}

const MATCHER = rule<TokenKind, TextAndMatcher>()
const EXP = rule<TokenKind, TextAndMatcher>()

function parseSearchDate(value: string): Date | null {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function buildDateOrAgeMatcher(qualifierText: string, ident: string, minusText: string): TextAndMatcher {
  const inverse = minusText !== ''
  const raw = minusText + qualifierText + ident
  if (qualifierText === 'after:' || qualifierText === 'before:') {
    const date = parseSearchDate(ident)
    if (!date) {
      return { text: raw, matcher: undefined }
    }
    return {
      text: '',
      matcher:
        qualifierText === 'after:'
          ? { type: 'dateAfter', dateAfter: date, inverse }
          : { type: 'dateBefore', dateBefore: date, inverse },
    }
  }
  try {
    const { direction, amount, unit } = parseRelativeDate(ident)
    return {
      text: '',
      matcher: {
        type: 'age',
        relativeDate: {
          // "newer" (>=) and "older" (<) are exact complements
          direction: inverse ? (direction === 'newer' ? 'older' : 'newer') : direction,
          amount,
          unit,
        },
      },
    }
  } catch {
    return { text: raw, matcher: undefined }
  }
}

function buildQualifierMatcher(qualifierText: string, ident: string, minusText: string): TextAndMatcher {
  const inverse = minusText !== ''
  switch (qualifierText) {
    case 'url:':
      return { text: '', matcher: { type: 'url', url: ident, inverse } }
    case 'title:':
      return { text: '', matcher: { type: 'title', title: ident, inverse } }
    case 'has:':
      if (ident === 'notes') {
        return { text: '', matcher: { type: 'hasNotes', hasNotes: !inverse } }
      }
      if (ident === 'highlights') {
        return {
          text: '',
          matcher: { type: 'hasHighlights', hasHighlights: !inverse },
        }
      }
      return { text: minusText + qualifierText + ident, matcher: undefined }
    case '#':
    case 'tag:':
      return { text: '', matcher: { type: 'tagName', tagName: ident, inverse } }
    case 'list:':
      return {
        text: '',
        matcher: { type: 'listName', listName: ident, inverse },
      }
    case 'feed:':
      return {
        text: '',
        matcher: { type: 'rssFeedName', feedName: ident, inverse },
      }
    case 'source:':
      if (!isBookmarkSource(ident)) {
        return { text: minusText + qualifierText + ident, matcher: undefined }
      }
      return {
        text: '',
        matcher: { type: 'source', source: ident, inverse },
      }
    case 'after:':
    case 'before:':
    case 'age:':
      return buildDateOrAgeMatcher(qualifierText, ident, minusText)
    default:
      return { text: minusText + qualifierText + ident, matcher: undefined }
  }
}

MATCHER.setPattern(
  alt_sc(
    apply(seq(opt(alt(str('-'), str('!'))), kright(str('is:'), tok(TokenType.Ident))), ([minus, ident]) => {
      switch (ident.text) {
        case 'fav':
          return {
            text: '',
            matcher: { type: 'favourited', favourited: !minus },
          }
        case 'archived':
          return {
            text: '',
            matcher: { type: 'archived', archived: !minus },
          }
        case 'tagged':
          return {
            text: '',
            matcher: { type: 'tagged', tagged: !minus },
          }
        case 'inlist':
          return {
            text: '',
            matcher: { type: 'inlist', inList: !minus },
          }
        case 'link':
          return {
            text: '',
            matcher: {
              type: 'type',
              typeName: BookmarkTypes.LINK,
              inverse: !!minus,
            },
          }
        case 'text':
          return {
            text: '',
            matcher: {
              type: 'type',
              typeName: BookmarkTypes.TEXT,
              inverse: !!minus,
            },
          }
        case 'media':
          return {
            text: '',
            matcher: {
              type: 'type',
              typeName: BookmarkTypes.ASSET,
              inverse: !!minus,
            },
          }
        case 'broken':
          return {
            text: '',
            matcher: { type: 'brokenLinks', brokenLinks: !minus },
          }
        default:
          // If the token is not known, emit it as pure text
          return {
            text: `${minus?.text ?? ''}is:${ident.text}`,
            matcher: undefined,
          }
      }
    }),
    apply(
      seq(
        opt(alt(str('-'), str('!'))),
        alt(tok(TokenType.Qualifier), tok(TokenType.Hash)),
        alt(
          apply(tok(TokenType.Ident), tok => {
            return tok.text
          }),
          apply(tok(TokenType.StringLiteral), tok => {
            return tok.text.slice(1, -1)
          }),
        ),
      ),
      ([minus, qualifier, ident]) => buildQualifierMatcher(qualifier.text, ident, minus?.text ?? ''),
    ),
    // Ident or an incomlete qualifier
    apply(alt(tok(TokenType.Ident), tok(TokenType.Qualifier)), toks => {
      return {
        text: toks.text,
        matcher: undefined,
      }
    }),
    kmid(tok(TokenType.LParen), EXP, tok(TokenType.RParen)),
  ),
)

EXP.setPattern(
  lrec_sc(
    MATCHER,
    seq(
      alt(
        tok(TokenType.Space),
        kleft(tok(TokenType.And), tok(TokenType.Space)),
        kleft(tok(TokenType.Or), tok(TokenType.Space)),
      ),
      MATCHER,
    ),
    (toks, next) => {
      switch (next[0].kind) {
        case TokenType.Space:
        case TokenType.And:
          return {
            text: [toks.text, next[1].text].join(' ').trim(),
            matcher:
              !!toks.matcher || !!next[1].matcher
                ? {
                    type: 'and',
                    matchers: [toks.matcher, next[1].matcher].filter(a => !!a),
                  }
                : undefined,
          }
        case TokenType.Or:
          return {
            text: [toks.text, next[1].text].join(' ').trim(),
            matcher:
              !!toks.matcher || !!next[1].matcher
                ? {
                    type: 'or',
                    matchers: [toks.matcher, next[1].matcher].filter(a => !!a),
                  }
                : undefined,
          }
      }
    },
  ),
)

function flattenAndsAndOrs(matcher: Matcher): Matcher {
  if (matcher.type !== 'and' && matcher.type !== 'or') {
    return matcher
  }
  if (matcher.matchers.length === 1) {
    return flattenAndsAndOrs(matcher.matchers[0])
  }
  const flattened: Matcher[] = []
  for (let m of matcher.matchers) {
    // If inside the matcher is another matcher of the same type, flatten it
    m = flattenAndsAndOrs(m)
    if (m.type === matcher.type) {
      flattened.push(...m.matchers)
    } else {
      flattened.push(m)
    }
  }
  matcher.matchers = flattened
  return matcher
}

function consumeTokenStream(token: Token<TokenKind>) {
  let str = ''
  let tok: Token<TokenKind> | undefined = token
  do {
    str += tok.text
    tok = tok.next
  } while (tok)
  return str
}

export function parseSearchQuery(query: string): TextAndMatcher & { result: 'full' | 'partial' | 'invalid' } {
  const parsed = EXP.parse(LexerToken.from(query.trim()))
  if (!parsed.successful || parsed.candidates.length !== 1) {
    // If the query is not valid, return the whole query as pure text
    return {
      text: query,
      result: 'invalid',
    }
  }

  const parseCandidate = parsed.candidates[0]
  if (parseCandidate.result.matcher) {
    parseCandidate.result.matcher = flattenAndsAndOrs(parseCandidate.result.matcher)
  }
  if (parseCandidate.nextToken) {
    // Parser failed to consume the whole query. This usually happen
    // when the user is still typing the query. Return the partial
    // result and the remaining query as pure text
    return {
      text: (parseCandidate.result.text + consumeTokenStream(parseCandidate.nextToken)).trim(),
      matcher: parseCandidate.result.matcher,
      result: 'partial',
    }
  }

  return {
    text: parseCandidate.result.text,
    matcher: parseCandidate.result.matcher,
    result: 'full',
  }
}
