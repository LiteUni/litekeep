import type { AuthedContext, RequestContext } from '../context/context'
import type { DB } from '@liteuni/litekeep-db'
import type { ZSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZBookmarkList, ZMergeList } from '@liteuni/litekeep-shared/schemas/lists'
import type { ZCursor } from '@liteuni/litekeep-shared/schemas/pagination'
import type { SQL } from 'drizzle-orm'
import { isUniqueConstraintError, sqlFalse } from '@liteuni/litekeep-db'
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarksInLists,
  bookmarkTexts,
  listCollaborators,
  ruleEngineRulesTable,
  users,
} from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import {
  zEditBookmarkListSchemaWithValidation,
  zMergeListSchema,
  zNewBookmarkListSchema,
} from '@liteuni/litekeep-shared/schemas/lists'
import { zRuleEngineRuleEventSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { parseSearchQuery } from '@liteuni/litekeep-shared/search'
import { getTextDisplayTitle } from '@liteuni/litekeep-shared/utils/bookmark-utils'
import { switchCase } from '@liteuni/litekeep-shared/utils/switch'
import { and, count, desc, eq, inArray, or, sql } from 'drizzle-orm'
import invariant from 'tiny-invariant'
import { z } from 'zod'
import { randomHex } from '../auth/crypto'
import { assertApiKeyScope } from '../auth/scopes'
import { buildImpersonatingAuthedContext } from '../context/impersonate'
import { badRequest, forbidden, internalError, notFound } from '../errors/app-error'
import { addLogFields, runWithRequestEventLog } from '../events/index'
import { enforceRateLimit } from '../rate-limit/rate-limit'
import { RuleEngine } from '../rules/rule-engine'
import { getBookmarksConditionFromMatcher } from '../search/search'
import { BareBookmark, Bookmark } from './bookmarks'
import { ListInvitation } from './list-invitations'
import { parseInput } from './validation'

export interface ListCollaboratorEntry {
  membershipId: string
}

function removeListFromRuleEvent(
  rule: { id: string; event: string },
  listId: string,
): 'delete' | { event: string } | null {
  let parsedEvent: unknown
  try {
    parsedEvent = JSON.parse(rule.event)
  } catch {
    console.error(`Failed to parse event JSON for rule ${rule.id}`)
    return null
  }

  const ruleEvent = zRuleEngineRuleEventSchema.safeParse(parsedEvent)
  if (!ruleEvent.success) {
    console.error(`Failed to validate event schema for rule ${rule.id}`)
    return null
  }

  const data = ruleEvent.data
  if (data.type !== 'addedToList' && data.type !== 'removedFromList') {
    return null
  }

  const filtered = data.listIds.filter((id: string) => id !== listId)
  if (filtered.length === data.listIds.length) {
    return null
  }
  if (filtered.length === 0) {
    return 'delete'
  }
  return {
    event: JSON.stringify({
      ...data,
      listIds: filtered,
    }),
  }
}

export abstract class List {
  protected readonly ctx: AuthedContext
  protected list: ZBookmarkList & { userId: string }

  constructor(ctx: AuthedContext, list: ZBookmarkList & { userId: string }) {
    this.ctx = ctx
    this.list = list
  }

  get id(): string {
    return this.list.id
  }

  get name(): string {
    return this.list.name
  }

  asZBookmarkList(): ZBookmarkList {
    return {
      id: this.list.id,
      name: this.list.name,
      description: this.list.description,
      icon: this.list.icon,
      parentId: this.list.parentId,
      type: this.list.type,
      query: this.list.query,
      public: this.list.public,
      userRole: this.list.userRole,
      hasCollaborators: this.list.hasCollaborators,
    }
  }

  private static fromData(
    ctx: AuthedContext,
    list: ZBookmarkList & { userId: string },
    collaboratorEntry: ListCollaboratorEntry | null,
  ): ManualList | SmartList {
    if (list.type === 'smart') {
      return new SmartList(ctx, list)
    }
    return new ManualList(ctx, list, collaboratorEntry)
  }

  static async fromId(ctx: AuthedContext, id: string): Promise<ManualList | SmartList> {
    let list: (ZBookmarkList & { userId: string }) | undefined
    const owned = await ctx.db.query.bookmarkLists.findFirst({
      columns: { rssToken: false },
      where: and(eq(bookmarkLists.id, id), eq(bookmarkLists.userId, ctx.user.id)),
      with: {
        collaborators: {
          columns: { id: true },
          limit: 1,
        },
      },
    })
    if (owned) {
      list = {
        ...owned,
        userRole: 'owner',
        hasCollaborators: owned.collaborators.length > 0,
      }
    }

    let collaboratorEntry: ListCollaboratorEntry | null = null
    if (!list) {
      const collaborator = await ctx.db.query.listCollaborators.findFirst({
        where: and(eq(listCollaborators.listId, id), eq(listCollaborators.userId, ctx.user.id)),
        with: {
          list: {
            columns: { rssToken: false },
          },
        },
      })

      if (collaborator) {
        list = {
          ...collaborator.list,
          userRole: collaborator.role,
          hasCollaborators: true,
        }
        collaboratorEntry = {
          membershipId: collaborator.id,
        }
      }
    }

    if (!list) {
      throw notFound('List not found')
    }
    return List.fromData(ctx, list, collaboratorEntry)
  }

  private static async getPublicList(ctx: RequestContext, listId: string, token: string | null) {
    const listdb = await ctx.db.query.bookmarkLists.findFirst({
      where: and(
        eq(bookmarkLists.id, listId),
        or(eq(bookmarkLists.public, true), token !== null ? eq(bookmarkLists.rssToken, token) : undefined),
      ),
      with: {
        user: {
          columns: { name: true },
        },
      },
    })
    if (!listdb) {
      throw notFound('List not found')
    }
    return listdb
  }

  static async getPublicListMetadata(ctx: RequestContext, listId: string, token: string | null) {
    const listdb = await List.getPublicList(ctx, listId, token)
    return {
      userId: listdb.userId,
      name: listdb.name,
      description: listdb.description,
      icon: listdb.icon,
      ownerName: listdb.user.name,
    }
  }

  static async getPublicListContents(
    ctx: RequestContext,
    listId: string,
    token: string | null,
    pagination: {
      limit: number
      order: Exclude<ZSortOrder, 'relevance'>
      cursor: ZCursor | null | undefined
    },
  ) {
    const listdb = await List.getPublicList(ctx, listId, token)
    const authedCtx = await buildImpersonatingAuthedContext(listdb.userId, ctx.db, ctx.env)
    const listObj = List.fromData(
      authedCtx,
      {
        ...listdb,
        userRole: 'public',
        hasCollaborators: false,
      },
      null,
    )
    const numItems = await listObj.getSize()
    const list = listObj.asZBookmarkList()

    // Filter by listId so bookmarks contributed by collaborators stay included
    const bookmarksResult = await Bookmark.loadMulti(authedCtx, {
      listId: listObj.id,
      includeContent: false,
      limit: pagination.limit,
      sortOrder: pagination.order,
      cursor: pagination.cursor,
    })

    return {
      list: {
        icon: list.icon,
        name: list.name,
        description: list.description,
        ownerName: listdb.user.name,
        numItems,
      },
      bookmarks: await Promise.all(bookmarksResult.bookmarks.map(async b => b.asPublicBookmark())),
      nextCursor: bookmarksResult.nextCursor,
    }
  }

  private static async ensureValidParent(db: DB, userId: string, parentId: string, listId?: string): Promise<void> {
    const lists = await db
      .select({ id: bookmarkLists.id, parentId: bookmarkLists.parentId })
      .from(bookmarkLists)
      .where(eq(bookmarkLists.userId, userId))
    const parentById = new Map(lists.map(l => [l.id, l.parentId]))
    if (listId !== undefined && listId.length > 0 && parentById.get(listId) === parentId) {
      return
    }
    if (!parentById.has(parentId)) {
      throw badRequest('Parent list not found')
    }
    const visited = new Set<string>()
    let current: string | null | undefined = parentId
    while (current !== undefined && current !== null && current.length > 0 && !visited.has(current)) {
      if (current === listId) {
        throw badRequest("A list can't be nested under one of its descendants")
      }
      visited.add(current)
      current = parentById.get(current)
    }
  }

  static async create(
    ctx: AuthedContext,
    input: z.infer<typeof zNewBookmarkListSchema>,
  ): Promise<ManualList | SmartList> {
    if (input.parentId !== undefined && input.parentId !== null && input.parentId.length > 0) {
      await List.ensureValidParent(ctx.db, ctx.user.id, input.parentId)
    }
    const [result] = await ctx.db
      .insert(bookmarkLists)
      .values({
        name: input.name,
        description: input.description,
        icon: input.icon,
        userId: ctx.user.id,
        parentId: input.parentId,
        type: input.type,
        query: input.query,
      })
      .returning()
    return List.fromData(
      ctx,
      {
        ...result,
        userRole: 'owner',
        hasCollaborators: false,
      },
      null,
    )
  }

  static async getAll(ctx: AuthedContext) {
    const [ownedLists, sharedLists] = await Promise.all([List.getAllOwned(ctx), List.getSharedWithUser(ctx)])
    return [...ownedLists, ...sharedLists]
  }

  static async getSizes(ctx: AuthedContext, lists: readonly (ManualList | SmartList)[]): Promise<Map<string, number>> {
    const manualListIds = lists.filter(list => list.type === 'manual').map(list => list.id)
    const smartLists = lists.filter(list => list.type === 'smart')

    const [manualSizes, smartSizes] = await Promise.all([
      manualListIds.length > 0
        ? ctx.db
            .select({
              listId: bookmarksInLists.listId,
              size: count(),
            })
            .from(bookmarksInLists)
            .where(inArray(bookmarksInLists.listId, manualListIds))
            .groupBy(bookmarksInLists.listId)
        : Promise.resolve([]),
      Promise.all(smartLists.map(async list => [list.id, await list.getSize()] as const)),
    ])

    const sizes = new Map(lists.map(list => [list.id, 0]))
    for (const { listId, size } of manualSizes) {
      sizes.set(listId, size)
    }
    for (const [listId, size] of smartSizes) {
      sizes.set(listId, size)
    }
    return sizes
  }

  static async getAllOwned(ctx: AuthedContext): Promise<(ManualList | SmartList)[]> {
    const lists = await ctx.db.query.bookmarkLists.findMany({
      columns: { rssToken: false },
      where: and(eq(bookmarkLists.userId, ctx.user.id)),
      with: {
        collaborators: {
          columns: { id: true },
          limit: 1,
        },
      },
    })
    return lists.map(l =>
      List.fromData(
        ctx,
        {
          ...l,
          userRole: 'owner',
          hasCollaborators: l.collaborators.length > 0,
        },
        null,
      ),
    )
  }

  static async forBookmark(ctx: AuthedContext, bookmarkId: string) {
    const lists = await ctx.db.query.bookmarksInLists.findMany({
      where: eq(bookmarksInLists.bookmarkId, bookmarkId),
      with: {
        list: {
          columns: { rssToken: false },
          with: {
            collaborators: {
              where: eq(listCollaborators.userId, ctx.user.id),
              columns: {
                id: true,
                role: true,
              },
            },
          },
        },
      },
    })

    const ownerListIds = lists.filter(l => l.list.userId === ctx.user.id).map(l => l.list.id)

    const listsWithCollaborators = new Set<string>()
    if (ownerListIds.length > 0) {
      const collaborators = await ctx.db.query.listCollaborators.findMany({
        where: inArray(listCollaborators.listId, ownerListIds),
        columns: { listId: true },
      })
      for (const c of collaborators) {
        listsWithCollaborators.add(c.listId)
      }
    }

    return lists.flatMap(l => {
      let userRole: 'owner' | 'editor' | 'viewer' | null
      let collaboratorEntry: ListCollaboratorEntry | null = null
      if (l.list.collaborators.length > 0) {
        invariant(l.list.collaborators.length === 1)
        userRole = l.list.collaborators[0].role
        collaboratorEntry = {
          membershipId: l.list.collaborators[0].id,
        }
      } else if (l.list.userId === ctx.user.id) {
        userRole = 'owner'
      } else {
        userRole = null
      }
      return userRole
        ? [
            List.fromData(
              ctx,
              {
                ...l.list,
                userRole,
                hasCollaborators: userRole !== 'owner' ? true : listsWithCollaborators.has(l.list.id),
              },
              collaboratorEntry,
            ),
          ]
        : []
    })
  }

  canUserView(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: true,
      viewer: true,
      public: true,
    })
  }

  canUserEdit(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: true,
      viewer: false,
      public: false,
    })
  }

  canUserManage(): boolean {
    return switchCase(this.list.userRole, {
      owner: true,
      editor: false,
      viewer: false,
      public: false,
    })
  }

  ensureCanView(): void {
    if (!this.canUserView()) {
      throw forbidden('User is not allowed to view this list')
    }
  }

  ensureCanEdit(): void {
    if (!this.canUserEdit()) {
      throw forbidden('User is not allowed to edit this list')
    }
  }

  ensureCanManage(): void {
    if (!this.canUserManage()) {
      throw forbidden('User is not allowed to manage this list')
    }
  }

  protected async buildRuleCleanupStatements() {
    const rules = await this.ctx.db
      .select({
        id: ruleEngineRulesTable.id,
        event: ruleEngineRulesTable.event,
      })
      .from(ruleEngineRulesTable)
      .where(eq(ruleEngineRulesTable.userId, this.ctx.user.id))
    const rulesToDelete: string[] = []
    const rulesToUpdate: { id: string; event: string }[] = []

    for (const rule of rules) {
      const outcome = removeListFromRuleEvent(rule, this.list.id)
      if (outcome === 'delete') {
        rulesToDelete.push(rule.id)
      } else if (outcome) {
        rulesToUpdate.push({ id: rule.id, event: outcome.event })
      }
    }

    const statements = []
    if (rulesToDelete.length > 0) {
      statements.push(this.ctx.db.delete(ruleEngineRulesTable).where(inArray(ruleEngineRulesTable.id, rulesToDelete)))
    }
    for (const { id, event } of rulesToUpdate) {
      statements.push(this.ctx.db.update(ruleEngineRulesTable).set({ event }).where(eq(ruleEngineRulesTable.id, id)))
    }
    return statements
  }

  async delete(): Promise<void> {
    this.ensureCanManage()
    const existing = await this.ctx.db.query.bookmarkLists.findFirst({
      where: and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id)),
      columns: { id: true },
    })
    if (!existing) {
      throw notFound('List not found')
    }
    const cleanupStatements = await this.buildRuleCleanupStatements()
    const [deleted] = await this.ctx.db.batch([
      this.ctx.db
        .delete(bookmarkLists)
        .where(and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id)))
        .returning({ id: bookmarkLists.id }),
      ...cleanupStatements,
    ])
    if (deleted.length === 0) {
      throw notFound('List not found')
    }
  }

  async getChildren(): Promise<(ManualList | SmartList)[]> {
    const lists = await List.getAllOwned(this.ctx)
    const listById = new Map(lists.map(l => [l.id, l]))
    const adjacencyList = new Map<string, string[]>()

    for (const l of lists) {
      adjacencyList.set(l.id, [])
    }

    for (const l of lists) {
      const parentId = l.asZBookmarkList().parentId
      if (parentId !== undefined && parentId !== null && parentId.length > 0) {
        const currentChildren = adjacencyList.get(parentId) ?? []
        currentChildren.push(l.id)
        adjacencyList.set(parentId, currentChildren)
      }
    }

    const resultIds: string[] = []
    const queue: string[] = [this.list.id]
    const visited = new Set<string>([this.list.id])

    while (queue.length > 0) {
      const id = queue.pop()!
      const children = adjacencyList.get(id) ?? []
      for (const childId of children) {
        if (visited.has(childId)) {
          continue
        }
        visited.add(childId)
        queue.push(childId)
        resultIds.push(childId)
      }
    }

    return resultIds.map(id => listById.get(id)!)
  }

  async update(input: z.infer<typeof zEditBookmarkListSchemaWithValidation>): Promise<void> {
    this.ensureCanManage()
    const hasParent = input.parentId !== undefined && input.parentId !== null && input.parentId.length > 0
    if (hasParent) {
      await List.ensureValidParent(this.ctx.db, this.ctx.user.id, input.parentId!, this.list.id)
    }
    const parentCycleGuard = hasParent
      ? sql`NOT EXISTS (
          WITH RECURSIVE ancestors(id, parentId) AS (
            SELECT id, parentId FROM ${bookmarkLists} WHERE id = ${input.parentId!} AND userId = ${this.ctx.user.id}
            UNION ALL
            SELECT bl.id, bl.parentId FROM ${bookmarkLists} bl
            INNER JOIN ancestors a ON bl.id = a.parentId
            WHERE bl.userId = ${this.ctx.user.id}
          )
          SELECT 1 FROM ancestors WHERE id = ${this.list.id}
        )`
      : undefined
    const result = await this.ctx.db
      .update(bookmarkLists)
      .set({
        name: input.name,
        description: input.description,
        icon: input.icon,
        parentId: input.parentId,
        query: input.query,
        public: input.public,
      })
      .where(and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id), parentCycleGuard))
      .returning()

    if (result.length === 0) {
      if (hasParent) {
        const existing = await this.ctx.db.query.bookmarkLists.findFirst({
          where: and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id)),
          columns: { id: true },
        })
        if (existing) {
          throw badRequest("A list can't be nested under one of its descendants")
        }
      }
      throw notFound('List not found')
    }

    this.list = {
      ...result[0],
      userRole: this.list.userRole,
      hasCollaborators: this.list.hasCollaborators,
    }
  }

  private async setRssToken(token: string | null): Promise<void> {
    const res = await this.ctx.db
      .update(bookmarkLists)
      .set({ rssToken: token })
      .where(and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id)))
      .returning({ id: bookmarkLists.id })
    if (res.length === 0) {
      throw notFound('List not found')
    }
  }

  async getRssToken(): Promise<string | null> {
    this.ensureCanManage()
    const res = await this.ctx.db.query.bookmarkLists.findFirst({
      columns: { rssToken: true },
      where: and(eq(bookmarkLists.id, this.list.id), eq(bookmarkLists.userId, this.ctx.user.id)),
    })
    if (!res) {
      throw notFound('List not found')
    }
    return res.rssToken
  }

  async regenRssToken(): Promise<string> {
    this.ensureCanManage()
    const newToken = randomHex(32)
    await this.setRssToken(newToken)
    return newToken
  }

  async clearRssToken(): Promise<void> {
    this.ensureCanManage()
    await this.setRssToken(null)
  }

  async addCollaboratorByEmail(email: string, role: 'viewer' | 'editor'): Promise<string> {
    this.ensureCanManage()
    return ListInvitation.inviteByEmail(this.ctx, {
      email,
      role,
      listId: this.list.id,
      listName: this.list.name,
      listType: this.list.type,
      listOwnerId: this.list.userId,
      inviterUserId: this.ctx.user.id,
      inviterName: this.ctx.user.name ?? null,
    })
  }

  async removeCollaborator(userId: string): Promise<void> {
    this.ensureCanManage()
    const result = await this.ctx.db
      .delete(listCollaborators)
      .where(and(eq(listCollaborators.listId, this.list.id), eq(listCollaborators.userId, userId)))
      .returning({ id: listCollaborators.id })

    if (result.length === 0) {
      throw notFound('Collaborator not found')
    }
  }

  async leaveList(): Promise<void> {
    if (this.list.userRole === 'owner') {
      throw badRequest('List owners cannot leave their own list. Delete the list instead.')
    }

    const result = await this.ctx.db
      .delete(listCollaborators)
      .where(and(eq(listCollaborators.listId, this.list.id), eq(listCollaborators.userId, this.ctx.user.id)))
      .returning({ id: listCollaborators.id })

    if (result.length === 0) {
      throw notFound('Collaborator not found')
    }
  }

  async updateCollaboratorRole(userId: string, role: 'viewer' | 'editor'): Promise<void> {
    this.ensureCanManage()
    const result = await this.ctx.db
      .update(listCollaborators)
      .set({ role })
      .where(and(eq(listCollaborators.listId, this.list.id), eq(listCollaborators.userId, userId)))
      .returning({ id: listCollaborators.id })

    if (result.length === 0) {
      throw notFound('Collaborator not found')
    }
  }

  async getCollaborators() {
    this.ensureCanView()
    const isOwner = this.list.userId === this.ctx.user.id

    const [collaborators, invitations] = await Promise.all([
      this.ctx.db.query.listCollaborators.findMany({
        where: eq(listCollaborators.listId, this.list.id),
        with: {
          user: {
            columns: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      }),
      isOwner
        ? ListInvitation.invitationsForList(this.ctx, {
            listId: this.list.id,
          })
        : [],
    ])

    const owner = await this.ctx.db.query.users.findFirst({
      where: eq(users.id, this.list.userId),
      columns: {
        id: true,
        name: true,
        email: true,
        image: true,
      },
    })

    const collaboratorEntries = collaborators.map(c => ({
      id: c.id,
      userId: c.userId,
      role: c.role,
      status: 'accepted' as const,
      addedAt: c.addedAt,
      invitedAt: c.addedAt,
      user: {
        id: c.user.id,
        name: c.user.name,
        email: isOwner ? c.user.email : null,
        image: c.user.image,
      },
    }))

    return {
      collaborators: [...collaboratorEntries, ...invitations],
      owner: owner
        ? {
            id: owner.id,
            name: owner.name,
            email: isOwner ? owner.email : null,
            image: owner.image,
          }
        : null,
    }
  }

  static async getSharedWithUser(ctx: AuthedContext): Promise<(ManualList | SmartList)[]> {
    const collaborations = await ctx.db.query.listCollaborators.findMany({
      where: eq(listCollaborators.userId, ctx.user.id),
      with: {
        list: {
          columns: { rssToken: false },
        },
      },
    })

    return collaborations.map(c =>
      List.fromData(
        ctx,
        {
          ...c.list,
          userRole: c.role,
          hasCollaborators: true,
        },
        {
          membershipId: c.id,
        },
      ),
    )
  }

  abstract get type(): 'manual' | 'smart'
  abstract getBookmarkIds(): Promise<string[]>
  abstract getBookmarksCondition(visitedListIds?: Set<string>): Promise<SQL>
  abstract getSize(): Promise<number>
  abstract addBookmark(bookmarkId: string): Promise<void>
  abstract removeBookmark(bookmarkId: string): Promise<void>
  abstract mergeInto(targetList: List, deleteSourceAfterMerge: boolean): Promise<void>
}

export class SmartList extends List {
  private static readonly maxVisitedLists = 30
  private static readonly previewSampleSize = 3
  private static readonly previewTextPrefix = 2000

  static async preview(
    ctx: AuthedContext,
    query: string,
  ): Promise<{
    count: number
    sample: { id: string; title: string | null }[]
  }> {
    const parsedQuery = parseSearchQuery(query)
    if (parsedQuery.result !== 'full' || parsedQuery.text.length > 0) {
      throw badRequest('Smart search query is not valid')
    }
    if (!parsedQuery.matcher) {
      return { count: 0, sample: [] }
    }

    const condition = and(
      eq(bookmarks.userId, ctx.user.id),
      await getBookmarksConditionFromMatcher(ctx, parsedQuery.matcher),
    )
    const [[{ matches }], sample] = await Promise.all([
      ctx.db.select({ matches: count() }).from(bookmarks).where(condition),
      ctx.db
        .select({
          id: bookmarks.id,
          title: bookmarks.title,
          linkTitle: bookmarkLinks.title,
          url: bookmarkLinks.url,
          text: sql<string | null>`substr(${bookmarkTexts.text}, 1, ${SmartList.previewTextPrefix})`,
          fileName: bookmarkAssets.fileName,
        })
        .from(bookmarks)
        .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
        .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
        .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
        .where(condition)
        .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id))
        .limit(SmartList.previewSampleSize),
    ])

    return {
      count: matches,
      sample: sample.map(row => ({
        id: row.id,
        title:
          [
            row.title?.trim(),
            row.linkTitle?.trim(),
            row.url,
            row.fileName,
            row.text !== null && row.text.length > 0 ? getTextDisplayTitle(row.text) : null,
          ].find((v): v is string => v !== undefined && v !== null && v.length > 0) ?? null,
      })),
    }
  }

  parsedQuery: ReturnType<typeof parseSearchQuery> | null = null

  constructor(ctx: AuthedContext, list: ZBookmarkList & { userId: string }) {
    super(ctx, list)
  }

  get type(): 'smart' {
    invariant(this.list.type === 'smart')
    return this.list.type
  }

  get query(): string {
    invariant(this.list.query !== undefined && this.list.query !== null && this.list.query.length > 0)
    return this.list.query
  }

  getParsedQuery() {
    if (!this.parsedQuery) {
      const result = parseSearchQuery(this.query)
      if (result.result !== 'full') {
        throw new Error('Invalid smart list query')
      }
      this.parsedQuery = result
    }
    return this.parsedQuery
  }

  async getBookmarksCondition(visitedListIds = new Set<string>()): Promise<SQL> {
    if (visitedListIds.size >= SmartList.maxVisitedLists) {
      return sqlFalse()
    }

    if (visitedListIds.has(this.list.id)) {
      return sqlFalse()
    }

    const newVisitedListIds = new Set(visitedListIds)
    newVisitedListIds.add(this.list.id)

    const parsedQuery = this.getParsedQuery()
    if (!parsedQuery.matcher) {
      return sqlFalse()
    }
    return getBookmarksConditionFromMatcher(this.ctx, parsedQuery.matcher, newVisitedListIds)
  }

  async getBookmarkIds(): Promise<string[]> {
    const results = await this.ctx.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, this.ctx.user.id), await this.getBookmarksCondition()))
    return results.map(r => r.id)
  }

  async getSize(): Promise<number> {
    const results = await this.ctx.db
      .select({ count: count() })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, this.ctx.user.id), await this.getBookmarksCondition()))
    return results[0].count
  }

  async addBookmark(_bookmarkId: string): Promise<void> {
    throw badRequest('Smart lists cannot be added to')
  }

  async removeBookmark(_bookmarkId: string): Promise<void> {
    throw badRequest('Smart lists cannot be removed from')
  }

  async mergeInto(_targetList: List, _deleteSourceAfterMerge: boolean): Promise<void> {
    throw badRequest('Smart lists cannot be merged')
  }
}

export class ManualList extends List {
  private readonly collaboratorEntry: ListCollaboratorEntry | null

  constructor(
    ctx: AuthedContext,
    list: ZBookmarkList & { userId: string },
    collaboratorEntry: ListCollaboratorEntry | null,
  ) {
    super(ctx, list)
    this.collaboratorEntry = collaboratorEntry
  }

  get type(): 'manual' {
    invariant(this.list.type === 'manual')
    return this.list.type
  }

  async getBookmarkIds(): Promise<string[]> {
    const results = await this.ctx.db
      .select({ id: bookmarksInLists.bookmarkId })
      .from(bookmarksInLists)
      .where(eq(bookmarksInLists.listId, this.list.id))
    return results.map(r => r.id)
  }

  async getBookmarksCondition(_visitedListIds?: Set<string>): Promise<SQL> {
    return inArray(
      bookmarks.id,
      this.ctx.db
        .select({ id: bookmarksInLists.bookmarkId })
        .from(bookmarksInLists)
        .where(eq(bookmarksInLists.listId, this.list.id)),
    )
  }

  async getSize(): Promise<number> {
    const results = await this.ctx.db
      .select({ count: count() })
      .from(bookmarksInLists)
      .where(eq(bookmarksInLists.listId, this.list.id))
    return results[0].count
  }

  async addBookmark(bookmarkId: string): Promise<void> {
    this.ensureCanEdit()

    try {
      await this.ctx.db.insert(bookmarksInLists).values({
        listId: this.list.id,
        bookmarkId,
        listMembershipId: this.collaboratorEntry?.membershipId,
      })
      const bookmark = await this.ctx.db.query.bookmarks.findFirst({
        where: eq(bookmarks.id, bookmarkId),
        columns: { userId: true },
      })
      if (bookmark) {
        await RuleEngine.triggerOnEvent(
          bookmark.userId,
          bookmarkId,
          [{ type: 'addedToList', listId: this.list.id }],
          this.ctx.db,
          this.ctx.env,
        )
      }
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        return
      }
      throw internalError('Something went wrong', e)
    }
  }

  async removeBookmark(bookmarkId: string): Promise<void> {
    this.ensureCanEdit()

    const deleted = await this.ctx.db
      .delete(bookmarksInLists)
      .where(and(eq(bookmarksInLists.listId, this.list.id), eq(bookmarksInLists.bookmarkId, bookmarkId)))
      .returning({ bookmarkId: bookmarksInLists.bookmarkId })
    if (deleted.length === 0) {
      throw badRequest(`Bookmark ${bookmarkId} is already not in list ${this.list.id}`)
    }
    const bookmark = await this.ctx.db.query.bookmarks.findFirst({
      where: eq(bookmarks.id, bookmarkId),
      columns: { userId: true },
    })
    if (bookmark) {
      await RuleEngine.triggerOnEvent(
        bookmark.userId,
        bookmarkId,
        [{ type: 'removedFromList', listId: this.list.id }],
        this.ctx.db,
        this.ctx.env,
      )
    }
  }

  async update(input: z.infer<typeof zEditBookmarkListSchemaWithValidation>): Promise<void> {
    if (input.query !== undefined && input.query.length > 0) {
      throw badRequest('Manual lists cannot have a query')
    }
    return super.update(input)
  }

  async mergeInto(targetList: List, deleteSourceAfterMerge: boolean): Promise<void> {
    this.ensureCanManage()
    targetList.ensureCanManage()
    if (targetList.type !== 'manual') {
      throw badRequest('You can only merge into a manual list')
    }

    // Only move the caller's own bookmarks
    const ownedBookmarks = await this.ctx.db
      .select({ id: bookmarksInLists.bookmarkId })
      .from(bookmarksInLists)
      .innerJoin(bookmarks, eq(bookmarks.id, bookmarksInLists.bookmarkId))
      .where(and(eq(bookmarksInLists.listId, this.list.id), eq(bookmarks.userId, this.ctx.user.id)))

    const statements = []
    if (ownedBookmarks.length > 0) {
      statements.push(
        this.ctx.db
          .insert(bookmarksInLists)
          .values(
            ownedBookmarks.map(({ id }) => ({
              bookmarkId: id,
              listId: targetList.id,
            })),
          )
          .onConflictDoNothing(),
      )
    }
    if (deleteSourceAfterMerge) {
      statements.push(this.ctx.db.delete(bookmarkLists).where(eq(bookmarkLists.id, this.list.id)))
      statements.push(...(await this.buildRuleCleanupStatements()))
    }
    if (statements.length > 0) {
      await this.ctx.db.batch(statements as [(typeof statements)[0], ...typeof statements])
    }
  }
}

const zPreviewSmartQuerySchema = z.object({
  query: z.string().min(1),
})

const zAddCollaboratorSchema = z.object({
  listId: z.string(),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(['viewer', 'editor']),
})

const zUpdateCollaboratorRoleSchema = z.object({
  listId: z.string(),
  userId: z.string(),
  role: z.enum(['viewer', 'editor']),
})

const zDeleteListSchema = z.object({
  listId: z.string(),
  deleteChildren: z.boolean().optional().default(false),
})

export const listsService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewBookmarkListSchema>): Promise<ZBookmarkList> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const input = parseInput(zNewBookmarkListSchema, rawInput)
    return runWithRequestEventLog('list.create', ctx, async () => {
      const list = await List.create(ctx, input)
      addLogFields({ 'list.id': list.id })
      return list.asZBookmarkList()
    })
  },

  async edit(
    ctx: AuthedContext,
    rawInput: z.input<typeof zEditBookmarkListSchemaWithValidation>,
  ): Promise<ZBookmarkList> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const input = parseInput(zEditBookmarkListSchemaWithValidation, rawInput)
    const list = await List.fromId(ctx, input.listId)
    list.ensureCanManage()
    await list.update(input)
    if (input.public !== undefined) {
      await runWithRequestEventLog('list.share', ctx, async () => {
        addLogFields({
          'list.id': input.listId,
          'list.public': input.public,
        })
      })
    }
    return list.asZBookmarkList()
  },

  async merge(ctx: AuthedContext, rawInput: ZMergeList): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const input = parseInput(zMergeListSchema, rawInput)
    const [sourceList, targetList] = await Promise.all([
      List.fromId(ctx, input.sourceId),
      List.fromId(ctx, input.targetId),
    ])
    sourceList.ensureCanManage()
    targetList.ensureCanManage()
    await sourceList.mergeInto(targetList, input.deleteSourceAfterMerge)
  },

  async delete(ctx: AuthedContext, rawInput: z.input<typeof zDeleteListSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const input = parseInput(zDeleteListSchema, rawInput)
    const list = await List.fromId(ctx, input.listId)
    list.ensureCanManage()
    if (input.deleteChildren) {
      const children = await list.getChildren()
      await Promise.all(children.map(async l => l.delete()))
    }
    await list.delete()
  },

  async addToList(ctx: AuthedContext, rawInput: { listId: string; bookmarkId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const [list, bookmark] = await Promise.all([
      List.fromId(ctx, rawInput.listId),
      BareBookmark.bareFromId(ctx, rawInput.bookmarkId),
    ])
    list.ensureCanEdit()
    bookmark.ensureOwnership()
    await list.addBookmark(rawInput.bookmarkId)
  },

  async removeFromList(ctx: AuthedContext, rawInput: { listId: string; bookmarkId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanEdit()
    await list.removeBookmark(rawInput.bookmarkId)
  },

  async get(ctx: AuthedContext, rawInput: { listId: string }): Promise<ZBookmarkList> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanView()
    return list.asZBookmarkList()
  },

  async list(ctx: AuthedContext): Promise<{ lists: ZBookmarkList[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const results = await List.getAll(ctx)
    return { lists: results.map(l => l.asZBookmarkList()) }
  },

  async getListsOfBookmark(ctx: AuthedContext, rawInput: { bookmarkId: string }): Promise<{ lists: ZBookmarkList[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const bookmark = await BareBookmark.bareFromId(ctx, rawInput.bookmarkId)
    bookmark.ensureOwnership()
    const lists = await List.forBookmark(ctx, rawInput.bookmarkId)
    return { lists: lists.map(l => l.asZBookmarkList()) }
  },

  async stats(ctx: AuthedContext): Promise<{ stats: Map<string, number> }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const lists = await List.getAll(ctx)
    return { stats: await List.getSizes(ctx, lists) }
  },

  async previewSmartQuery(ctx: AuthedContext, rawInput: z.input<typeof zPreviewSmartQuerySchema>) {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const input = parseInput(zPreviewSmartQuerySchema, rawInput)
    return SmartList.preview(ctx, input.query)
  },

  async regenRssToken(ctx: AuthedContext, rawInput: { listId: string }): Promise<{ token: string }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanManage()
    return { token: await list.regenRssToken() }
  },

  async clearRssToken(ctx: AuthedContext, rawInput: { listId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanManage()
    await list.clearRssToken()
  },

  async getRssToken(ctx: AuthedContext, rawInput: { listId: string }): Promise<{ token: string | null }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanManage()
    return { token: await list.getRssToken() }
  },

  async addCollaborator(
    ctx: AuthedContext,
    rawInput: z.input<typeof zAddCollaboratorSchema>,
  ): Promise<{ invitationId: string }> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    await enforceRateLimit(ctx, {
      name: 'lists.addCollaborator',
      windowMs: 15 * 60 * 1000,
      maxRequests: 20,
    })
    const input = parseInput(zAddCollaboratorSchema, rawInput)
    const list = await List.fromId(ctx, input.listId)
    list.ensureCanManage()
    return {
      invitationId: await list.addCollaboratorByEmail(input.email, input.role),
    }
  },

  async removeCollaborator(ctx: AuthedContext, rawInput: { listId: string; userId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanManage()
    await list.removeCollaborator(rawInput.userId)
  },

  async updateCollaboratorRole(
    ctx: AuthedContext,
    rawInput: z.input<typeof zUpdateCollaboratorRoleSchema>,
  ): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const input = parseInput(zUpdateCollaboratorRoleSchema, rawInput)
    const list = await List.fromId(ctx, input.listId)
    list.ensureCanManage()
    await list.updateCollaboratorRole(input.userId, input.role)
  },

  async getCollaborators(ctx: AuthedContext, rawInput: { listId: string }) {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    const list = await List.fromId(ctx, rawInput.listId)
    list.ensureCanView()
    return list.getCollaborators()
  },

  async acceptInvitation(ctx: AuthedContext, rawInput: { invitationId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const invitation = await ListInvitation.fromId(ctx, rawInput.invitationId)
    await invitation.accept()
  },

  async declineInvitation(ctx: AuthedContext, rawInput: { invitationId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const invitation = await ListInvitation.fromId(ctx, rawInput.invitationId)
    await invitation.decline()
  },

  async revokeInvitation(ctx: AuthedContext, rawInput: { invitationId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const invitation = await ListInvitation.fromId(ctx, rawInput.invitationId)
    await invitation.revoke()
  },

  async getPendingInvitations(ctx: AuthedContext) {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'read'))
    return {
      invitations: await ListInvitation.pendingForUser(ctx),
    }
  },

  async leaveList(ctx: AuthedContext, rawInput: { listId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('lists', 'readwrite'))
    const list = await List.fromId(ctx, rawInput.listId)
    await list.leaveList()
  },
}
