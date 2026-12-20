import type { AuthedContext } from '../context/context'
import type { Matcher } from '@liteuni/litekeep-shared/schemas/search'
import type { SQL } from 'drizzle-orm'
import { ciLike, ciNotLike, sqlFalse } from '@liteuni/litekeep-db'
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarksInLists,
  bookmarkTags,
  highlights,
  rssFeedImportsTable,
  rssFeedsTable,
  tagsOnBookmarks,
} from '@liteuni/litekeep-db/schema'
import { toAbsoluteDate } from '@liteuni/litekeep-shared/utils/relative-date-utils'
import {
  and,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notExists,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'

// SQLite caps expression depth at 1000, so balance trees to log2(N) depth
function combineBalanced(op: typeof and | typeof or, conditions: SQL[]): SQL {
  if (conditions.length === 0) {
    return sqlFalse()
  }
  if (conditions.length === 1) {
    return conditions[0]
  }
  const mid = Math.ceil(conditions.length / 2)
  return op(combineBalanced(op, conditions.slice(0, mid)), combineBalanced(op, conditions.slice(mid)))!
}

function buildTitleMatcherCondition(db: AuthedContext['db'], matcher: Extract<Matcher, { type: 'title' }>): SQL {
  const linkTitleMatches = exists(
    db
      .select()
      .from(bookmarkLinks)
      .where(and(eq(bookmarkLinks.id, bookmarks.id), ciLike(bookmarkLinks.title, `%${matcher.title}%`))),
  )
  if (matcher.inverse) {
    return and(or(isNull(bookmarks.title), ciNotLike(bookmarks.title, `%${matcher.title}%`)), not(linkTitleMatches))!
  }
  return or(ciLike(bookmarks.title, `%${matcher.title}%`), linkTitleMatches)!
}

function buildBrokenLinksMatcherCondition(db: AuthedContext['db'], brokenOnly: boolean): SQL {
  const linkFilter = brokenOnly
    ? or(
        eq(bookmarkLinks.crawlStatus, 'failure'),
        lt(bookmarkLinks.crawlStatusCode, 200),
        gt(bookmarkLinks.crawlStatusCode, 299),
      )
    : and(
        eq(bookmarkLinks.crawlStatus, 'success'),
        gte(bookmarkLinks.crawlStatusCode, 200),
        lte(bookmarkLinks.crawlStatusCode, 299),
      )

  return exists(
    db
      .select()
      .from(bookmarkLinks)
      .where(and(eq(bookmarkLinks.id, bookmarks.id), linkFilter)),
  )
}

async function buildListNameMatcherCondition(
  ctx: AuthedContext,
  matcher: Extract<Matcher, { type: 'listName' }>,
  visitedListIds: Set<string>,
): Promise<SQL> {
  const lists = await ctx.db.query.bookmarkLists.findMany({
    where: and(eq(bookmarkLists.userId, ctx.user.id), eq(bookmarkLists.name, matcher.listName)),
  })
  if (lists.length === 0) {
    return sqlFalse()
  }

  const { List } = await import('../services/lists')
  const conditions = await Promise.all(
    lists.map(async list => {
      const listModel = await List.fromId(ctx, list.id)
      return listModel.getBookmarksCondition(visitedListIds)
    }),
  )
  const inLists = combineBalanced(or, conditions)
  // Coalesce smart-list expressions because LIKE on a NULL column yields NULL
  return matcher.inverse ? sql`NOT COALESCE(${inLists}, false)` : inLists
}

function buildUrlMatcherCondition(db: AuthedContext['db'], matcher: Extract<Matcher, { type: 'url' }>): SQL {
  const comp = matcher.inverse ? ciNotLike : ciLike
  return or(
    exists(
      db
        .select()
        .from(bookmarkLinks)
        .where(and(eq(bookmarkLinks.id, bookmarks.id), comp(bookmarkLinks.url, `%${matcher.url}%`))),
    ),
    exists(
      db
        .select()
        .from(bookmarkAssets)
        .where(
          and(
            eq(bookmarkAssets.id, bookmarks.id),
            isNotNull(bookmarkAssets.sourceUrl),
            comp(bookmarkAssets.sourceUrl, `%${matcher.url}%`),
          ),
        ),
    ),
  )!
}

function buildTagNameMatcherCondition(
  db: AuthedContext['db'],
  userId: string,
  matcher: Extract<Matcher, { type: 'tagName' }>,
): SQL {
  const comp = matcher.inverse ? notInArray : inArray
  return comp(
    bookmarks.id,
    db
      .select({ id: tagsOnBookmarks.bookmarkId })
      .from(tagsOnBookmarks)
      .innerJoin(bookmarkTags, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
      .where(and(eq(bookmarkTags.userId, userId), sql`lower(${bookmarkTags.name}) = lower(${matcher.tagName})`)),
  )
}

function buildRssFeedNameMatcherCondition(
  db: AuthedContext['db'],
  userId: string,
  matcher: Extract<Matcher, { type: 'rssFeedName' }>,
): SQL {
  const comp = matcher.inverse ? notInArray : inArray
  return comp(
    bookmarks.id,
    db
      .select({ id: rssFeedImportsTable.bookmarkId })
      .from(rssFeedImportsTable)
      .innerJoin(rssFeedsTable, eq(rssFeedImportsTable.rssFeedId, rssFeedsTable.id))
      .where(
        and(
          // NOT IN never matches if the subquery yields a NULL row
          isNotNull(rssFeedImportsTable.bookmarkId),
          eq(rssFeedsTable.userId, userId),
          eq(rssFeedsTable.name, matcher.feedName),
        ),
      ),
  )
}

type PresenceMatcher = Extract<Matcher, { type: 'tagged' | 'inlist' | 'hasNotes' | 'hasHighlights' }>
type PropertyMatcher = Extract<Matcher, { type: 'dateAfter' | 'dateBefore' | 'age' | 'type' | 'source' }>

function buildPresenceMatcherCondition(db: AuthedContext['db'], userId: string, matcher: PresenceMatcher): SQL {
  switch (matcher.type) {
    case 'tagged':
      return (matcher.tagged ? exists : notExists)(
        db.select().from(tagsOnBookmarks).where(eq(tagsOnBookmarks.bookmarkId, bookmarks.id)),
      )
    case 'inlist':
      return (matcher.inList ? exists : notExists)(
        db.select().from(bookmarksInLists).where(eq(bookmarksInLists.bookmarkId, bookmarks.id)),
      )
    case 'hasNotes':
      return matcher.hasNotes
        ? and(isNotNull(bookmarks.note), ne(bookmarks.note, ''))!
        : or(isNull(bookmarks.note), eq(bookmarks.note, ''))!
    case 'hasHighlights':
      return (matcher.hasHighlights ? inArray : notInArray)(
        bookmarks.id,
        db.select({ id: highlights.bookmarkId }).from(highlights).where(eq(highlights.userId, userId)),
      )
  }
}

function buildPropertyMatcherCondition(matcher: PropertyMatcher): SQL {
  switch (matcher.type) {
    case 'dateAfter':
      return (matcher.inverse ? lt : gte)(bookmarks.createdAt, matcher.dateAfter)
    case 'dateBefore': {
      // before:<date> is inclusive of the whole day
      const endOfDay = new Date(matcher.dateBefore.getTime() + 24 * 60 * 60 * 1000)
      return (matcher.inverse ? gte : lt)(bookmarks.createdAt, endOfDay)
    }
    case 'age':
      return (matcher.relativeDate.direction === 'newer' ? gte : lt)(
        bookmarks.createdAt,
        toAbsoluteDate(matcher.relativeDate),
      )
    case 'type':
      return (matcher.inverse ? ne : eq)(bookmarks.type, matcher.typeName)
    case 'source':
      return matcher.inverse
        ? or(ne(bookmarks.source, matcher.source), isNull(bookmarks.source))!
        : eq(bookmarks.source, matcher.source)
  }
}

export async function getBookmarksConditionFromMatcher(
  ctx: AuthedContext,
  matcher: Matcher,
  visitedListIds = new Set<string>(),
): Promise<SQL> {
  const { db } = ctx
  const userId = ctx.user.id

  switch (matcher.type) {
    case 'tagName':
      return buildTagNameMatcherCondition(db, userId, matcher)
    case 'listName':
      return buildListNameMatcherCondition(ctx, matcher, visitedListIds)
    case 'rssFeedName':
      return buildRssFeedNameMatcherCondition(db, userId, matcher)
    case 'archived':
      return matcher.archived ? sql`${bookmarks.archived} = 1` : sql`${bookmarks.archived} = 0`
    case 'url':
      return buildUrlMatcherCondition(db, matcher)
    case 'title':
      return buildTitleMatcherCondition(db, matcher)
    case 'favourited':
      return matcher.favourited ? sql`${bookmarks.favourited} = 1` : sql`${bookmarks.favourited} = 0`
    case 'brokenLinks':
      return buildBrokenLinksMatcherCondition(db, matcher.brokenLinks)
    case 'tagged':
    case 'inlist':
    case 'hasNotes':
    case 'hasHighlights':
      return buildPresenceMatcherCondition(db, userId, matcher)
    case 'dateAfter':
    case 'dateBefore':
    case 'age':
    case 'type':
    case 'source':
      return buildPropertyMatcherCondition(matcher)
    case 'and':
    case 'or': {
      const combiner = matcher.type === 'and' ? and : or
      const conditions = await Promise.all(
        matcher.matchers.map(async m => getBookmarksConditionFromMatcher(ctx, m, visitedListIds)),
      )
      return combineBalanced(combiner, conditions)
    }
    default: {
      const exhaustiveCheck: never = matcher
      throw new Error(`Unknown matcher type: ${String(exhaustiveCheck)}`)
    }
  }
}

export async function getBookmarkIdsFromMatcher(ctx: AuthedContext, matcher: Matcher): Promise<string[]> {
  const condition = await getBookmarksConditionFromMatcher(ctx, matcher)
  const results = await ctx.db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.user.id), condition))
  return results.map(r => r.id)
}
