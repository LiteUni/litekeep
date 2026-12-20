import type { AuthedContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { EnqueueOptions } from '@liteuni/litekeep-shared/queueing'
import type {
  RuleEngineAction,
  RuleEngineCondition,
  RuleEngineEvent,
  RuleEngineRule,
} from '@liteuni/litekeep-shared/schemas/rules'
import { bookmarks, ruleEngineRulesTable, tagsOnBookmarks } from '@liteuni/litekeep-db/schema'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { zRuleEngineRuleEventSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { and, eq } from 'drizzle-orm'
import { buildCrawlIdempotencyKey, LowPriorityCrawlerQueue, queuePriority, RuleEngineQueue } from '../queues/queues'
import { List } from '../services/lists'
import { RuleEngineRuleModel } from '../services/rules'

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((value, index) => deepEqual(value, b[index]))
  }
  const aObj = a as Record<string, unknown>
  const bObj = b as Record<string, unknown>
  const aKeys = Object.keys(aObj)
  const bKeys = Object.keys(bObj)
  if (aKeys.length !== bKeys.length) {
    return false
  }
  return aKeys.every(key => Object.hasOwn(bObj, key) && deepEqual(aObj[key], bObj[key]))
}

async function fetchBookmark(db: DB, bookmarkId: string) {
  return db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: {
        columns: {
          url: true,
          title: true,
        },
      },
      text: true,
      asset: true,
      tagsOnBookmarks: true,
      rssFeeds: {
        columns: {
          rssFeedId: true,
        },
      },
      user: {
        columns: {},
        with: {
          rules: {
            with: {
              actions: true,
            },
          },
        },
      },
    },
  })
}

type ReturnedBookmark = NonNullable<Awaited<ReturnType<typeof fetchBookmark>>>

export interface RuleEngineEvaluationResult {
  type: 'success' | 'failure'
  ruleId: string
  message: string
}

export class RuleEngine {
  private readonly ctx: AuthedContext
  private readonly bookmark: Omit<ReturnedBookmark, 'user'>
  private readonly rules: RuleEngineRule[]

  private constructor(ctx: AuthedContext, bookmark: Omit<ReturnedBookmark, 'user'>, rules: RuleEngineRule[]) {
    this.ctx = ctx
    this.bookmark = bookmark
    this.rules = rules
  }

  private get bookmarkTitle(): string {
    return this.bookmark.title ?? (this.bookmark.type === BookmarkTypes.LINK ? this.bookmark.link?.title : '') ?? ''
  }

  static doesEventMatchRule(ruleEvent: RuleEngineRule['event'], event: RuleEngineEvent): boolean {
    if (
      ruleEvent.type === event.type &&
      'listIds' in ruleEvent &&
      (event.type === 'addedToList' || event.type === 'removedFromList')
    ) {
      return ruleEvent.listIds.includes(event.listId)
    }
    return deepEqual(ruleEvent, event)
  }

  static async matchesAnyRule(userId: string, events: RuleEngineEvent[], db: DB): Promise<boolean> {
    if (events.length === 0) {
      return false
    }

    const enabledRules = await db.query.ruleEngineRulesTable.findMany({
      where: and(eq(ruleEngineRulesTable.userId, userId), eq(ruleEngineRulesTable.enabled, true)),
      columns: {
        event: true,
      },
    })
    return enabledRules.some(rule => {
      let parsedEvent: unknown
      try {
        parsedEvent = JSON.parse(rule.event)
      } catch {
        return false
      }
      const ruleEvent = zRuleEngineRuleEventSchema.safeParse(parsedEvent)
      if (!ruleEvent.success) {
        return false
      }
      return events.some(event => RuleEngine.doesEventMatchRule(ruleEvent.data, event))
    })
  }

  static async triggerOnEvent(
    userId: string,
    bookmarkId: string,
    events: RuleEngineEvent[],
    db: DB,
    env: LitekeepEnv,
    opts?: EnqueueOptions,
  ): Promise<void> {
    if (!(await RuleEngine.matchesAnyRule(userId, events, db))) {
      return
    }

    await RuleEngineQueue.enqueue(env, { bookmarkId, events }, opts)
  }

  static async forBookmark(ctx: AuthedContext, bookmarkId: string): Promise<RuleEngine | null> {
    const [bookmark, rules] = await Promise.all([fetchBookmark(ctx.db, bookmarkId), RuleEngineRuleModel.getAll(ctx)])
    if (!bookmark) {
      return null
    }
    return new RuleEngine(
      ctx,
      bookmark,
      rules.map(r => r.rule),
    )
  }

  doesBookmarkMatchConditions(condition: RuleEngineCondition): boolean {
    switch (condition.type) {
      case 'alwaysTrue':
        return true
      case 'urlContains':
        return (this.bookmark.link?.url ?? '').includes(condition.str)
      case 'urlDoesNotContain':
        return this.bookmark.type === BookmarkTypes.LINK && !(this.bookmark.link?.url ?? '').includes(condition.str)
      case 'titleContains':
        return this.bookmarkTitle.includes(condition.str)
      case 'titleDoesNotContain':
        return !this.bookmarkTitle.includes(condition.str)
      case 'importedFromFeed':
        return this.bookmark.rssFeeds.some(f => f.rssFeedId === condition.feedId)
      case 'bookmarkTypeIs':
        return this.bookmark.type === condition.bookmarkType
      case 'bookmarkSourceIs':
        return this.bookmark.source === condition.source
      case 'hasTag':
        return this.bookmark.tagsOnBookmarks.some(t => t.tagId === condition.tagId)
      case 'isFavourited':
        return this.bookmark.favourited
      case 'isArchived':
        return this.bookmark.archived
      case 'and':
        return condition.conditions.every(c => this.doesBookmarkMatchConditions(c))
      case 'or':
        return condition.conditions.some(c => this.doesBookmarkMatchConditions(c))
      default: {
        const exhaustiveCheck: never = condition
        void exhaustiveCheck
        return false
      }
    }
  }

  async evaluateRule(rule: RuleEngineRule, event: RuleEngineEvent): Promise<RuleEngineEvaluationResult[]> {
    if (!rule.enabled) {
      return []
    }
    if (!RuleEngine.doesEventMatchRule(rule.event, event)) {
      return []
    }
    if (!this.doesBookmarkMatchConditions(rule.condition)) {
      return []
    }
    const results = await Promise.allSettled(rule.actions.map(async action => this.executeAction(action)))
    return results.map(result => {
      if (result.status === 'fulfilled') {
        return {
          type: 'success',
          ruleId: rule.id,
          message: result.value,
        }
      }
      return {
        type: 'failure',
        ruleId: rule.id,
        message: (result.reason as Error).message,
      }
    })
  }

  async executeAction(action: RuleEngineAction): Promise<string> {
    switch (action.type) {
      case 'addTag': {
        await this.ctx.db
          .insert(tagsOnBookmarks)
          .values([
            {
              attachedBy: 'human',
              bookmarkId: this.bookmark.id,
              tagId: action.tagId,
            },
          ])
          .onConflictDoNothing()
        return `Added tag ${action.tagId}`
      }
      case 'removeTag': {
        await this.ctx.db
          .delete(tagsOnBookmarks)
          .where(and(eq(tagsOnBookmarks.tagId, action.tagId), eq(tagsOnBookmarks.bookmarkId, this.bookmark.id)))
        return `Removed tag ${action.tagId}`
      }
      case 'addToList': {
        const list = await List.fromId(this.ctx, action.listId)
        await list.addBookmark(this.bookmark.id)
        return `Added to list ${action.listId}`
      }
      case 'removeFromList': {
        const list = await List.fromId(this.ctx, action.listId)
        await list.removeBookmark(this.bookmark.id)
        return `Removed from list ${action.listId}`
      }
      case 'downloadFullPageArchive': {
        const payload = {
          bookmarkId: this.bookmark.id,
          archiveFullPage: true,
          offlineCopiesOnly: true,
        }
        await LowPriorityCrawlerQueue.enqueue(this.ctx.env, payload, {
          groupId: this.bookmark.userId,
          priority: queuePriority.low,
          idempotencyKey: buildCrawlIdempotencyKey(payload),
        })
        return 'Enqueued full page archive'
      }
      case 'favouriteBookmark': {
        await this.ctx.db.update(bookmarks).set({ favourited: true }).where(eq(bookmarks.id, this.bookmark.id))
        return 'Marked as favourited'
      }
      case 'archiveBookmark': {
        await this.ctx.db.update(bookmarks).set({ archived: true }).where(eq(bookmarks.id, this.bookmark.id))
        return 'Marked as archived'
      }
      default: {
        const exhaustiveCheck: never = action
        void exhaustiveCheck
        return ''
      }
    }
  }

  async onEvent(event: RuleEngineEvent): Promise<RuleEngineEvaluationResult[]> {
    const results = await Promise.all(this.rules.map(async rule => this.evaluateRule(rule, event)))
    return results.flat()
  }
}
