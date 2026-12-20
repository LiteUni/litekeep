import type { AuthedContext } from '../context/context'
import type { ZUserBookmarkCounts, ZUserSettings, ZUserStats, ZWrappedStats } from './user-types'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { zAdminUserSchema } from '@liteuni/litekeep-shared/schemas/admin'
import { isUniqueConstraintError, sqlInstr } from '@liteuni/litekeep-db'
import {
  accounts,
  assets,
  bookmarkLinks,
  bookmarkLists,
  bookmarks,
  bookmarkTags,
  highlights,
  tagsOnBookmarks,
  users,
} from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getAdminApiKeyScope, getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zUpdateUserProfileSchema, zUpdateUserSettingsSchema } from '@liteuni/litekeep-shared/schemas/users'
import { WRAPPED_MIN_BOOKMARKS, WRAPPED_YEAR } from '@liteuni/litekeep-shared/wrapped'
import { and, count, desc, eq, gte, lt, sql } from 'drizzle-orm'
import invariant from 'tiny-invariant'
import { z } from 'zod'
import { credentialProviderId, hasPassword, hashPassword, verifyUserPassword } from '../auth/passwords'
import { assertAdmin, assertApiKeyScope } from '../auth/scopes'
import { badRequest, internalError, notFound, unauthorized } from '../errors/app-error'
import { addLogFields, runWithRequestEventLog } from '../events/index'
import { EmbeddingsQueue, SearchIndexingQueue } from '../queues/queues'
import { deleteAsset, deleteUserAssets } from '../storage/asset-db'
import { QuotaService } from '../storage/quota'
import { parseInput } from './validation'
import { longestStreak, makeZonedPartsGetter, startOfYearInTimeZone } from './wrapped'

type ZAdminUser = z.infer<typeof zAdminUserSchema>

export const zWhoAmIWithRoleSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  email: z.string().nullish(),
  image: z.string().nullish(),
  localUser: z.boolean(),
  role: z.enum(['admin', 'user']).nullable(),
})
export type ZWhoAmI = z.infer<typeof zWhoAmIWithRoleSchema>

export interface UserStorageStats {
  totalAssetSize: number
  storageQuota: number | null
  totalAssets: number
  assetsByType: {
    type: string
    count: number
    totalSize: number
  }[]
}

export class User {
  protected readonly ctx: AuthedContext
  user: typeof users.$inferSelect

  constructor(ctx: AuthedContext, user: typeof users.$inferSelect) {
    this.ctx = ctx
    this.user = user
  }

  static async fromId_DANGEROUS(ctx: AuthedContext, id: string): Promise<User> {
    const user = await ctx.db.query.users.findFirst({
      where: eq(users.id, id),
    })

    if (!user) {
      throw notFound('User not found')
    }

    return new User(ctx, user)
  }

  static async fromCtx(ctx: AuthedContext): Promise<User> {
    return User.fromId_DANGEROUS(ctx, ctx.user.id)
  }

  static async createRaw(
    db: DB,
    input: {
      name: string
      email: string
      password?: string
      role?: 'user' | 'admin'
      emailVerified?: boolean
    },
    env?: LitekeepEnv,
  ) {
    const config = getServerConfig(env)
    const passwordHash =
      input.password !== undefined && input.password.length > 0 ? await hashPassword(input.password) : undefined

    let userRole = input.role
    if (!userRole) {
      const [{ count: userCount }] = await db.select({ count: count() }).from(users)
      userRole = userCount === 0 ? 'admin' : 'user'
    }

    const userId = globalThis.crypto.randomUUID()
    const insertUserStmt = db
      .insert(users)
      .values({
        id: userId,
        name: input.name,
        email: input.email.toLowerCase(),
        role: userRole,
        emailVerified: input.emailVerified ?? false,
        bookmarkQuota: config.quotas.default.bookmarkLimit,
        storageQuota: config.quotas.default.assetSizeBytes,
        bookmarkClickAction: 'expand_bookmark_preview',
      })
      .returning()

    try {
      if (passwordHash !== undefined && passwordHash.length > 0) {
        const [insertedUsers] = await db.batch([
          insertUserStmt,
          db.insert(accounts).values({
            userId,
            accountId: userId,
            providerId: credentialProviderId,
            password: passwordHash,
          }),
        ])
        return insertedUsers[0]
      }
      const [result] = await insertUserStmt
      return result
    } catch (e) {
      if (isUniqueConstraintError(e)) {
        throw badRequest('Email is already taken')
      }
      throw internalError('Something went wrong', e)
    }
  }

  static async getAll(ctx: AuthedContext): Promise<User[]> {
    const allUsers = await ctx.db.query.users.findMany()
    return allUsers.map(u => new User(ctx, u))
  }

  private static async deleteInternal(db: DB, env: LitekeepEnv, userId: string): Promise<void> {
    const res = await db.delete(users).where(eq(users.id, userId)).returning({ id: users.id })

    if (res.length === 0) {
      throw notFound('User not found')
    }

    // Bookmarks cascade-delete, so clean assets and search/vector indices explicitly
    const results = await Promise.allSettled([
      deleteUserAssets({ env, userId }),
      SearchIndexingQueue.enqueue(env, { userId, type: 'delete_user' }, { idempotencyKey: `delete_user:${userId}` }),
      EmbeddingsQueue.enqueue(env, { userId, type: 'delete_user' }, { idempotencyKey: `delete_user:${userId}` }),
    ])
    const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failure) {
      throw failure.reason
    }
  }

  static async deleteAsAdmin(adminCtx: AuthedContext, userId: string): Promise<void> {
    invariant(adminCtx.user.role === 'admin', 'Only admins can delete users')
    await User.deleteInternal(adminCtx.db, adminCtx.env, userId)
  }

  async deleteAccount(password?: string): Promise<void> {
    invariant(
      this.ctx.user.email !== undefined && this.ctx.user.email !== null && this.ctx.user.email.length > 0,
      'A user always has an email specified',
    )

    if (await this.isLocalUser()) {
      if (password === undefined || password.length === 0) {
        throw badRequest('Password is required for local accounts')
      }

      if (!(await verifyUserPassword(this.ctx.db, this.user.id, password))) {
        throw unauthorized('Invalid password')
      }
    }

    await User.deleteInternal(this.ctx.db, this.ctx.env, this.user.id)
  }

  async getSettings(): Promise<ZUserSettings> {
    const settings = await this.ctx.db.query.users.findFirst({
      where: eq(users.id, this.user.id),
      columns: {
        bookmarkClickAction: true,
        archiveDisplayBehaviour: true,
        timezone: true,
        backupsEnabled: true,
        backupsFrequency: true,
        backupsRetentionDays: true,
        readerFontSize: true,
        readerLineHeight: true,
        readerFontFamily: true,
        autoTaggingEnabled: true,
        autoSummarizationEnabled: true,
        tagStyle: true,
        curatedTagIds: true,
        inferredTagLang: true,
      },
    })

    if (!settings) {
      throw notFound('User settings not found')
    }

    return {
      bookmarkClickAction: settings.bookmarkClickAction,
      archiveDisplayBehaviour: settings.archiveDisplayBehaviour,
      timezone: resolveUserTimezone(settings.timezone),
      backupsEnabled: settings.backupsEnabled,
      backupsFrequency: settings.backupsFrequency,
      backupsRetentionDays: settings.backupsRetentionDays,
      readerFontSize: settings.readerFontSize,
      readerLineHeight: settings.readerLineHeight,
      readerFontFamily: settings.readerFontFamily,
      autoTaggingEnabled: settings.autoTaggingEnabled,
      autoSummarizationEnabled: settings.autoSummarizationEnabled,
      tagStyle: settings.tagStyle ?? 'as-generated',
      curatedTagIds: settings.curatedTagIds ?? null,
      inferredTagLang: settings.inferredTagLang,
    }
  }

  async updateSettings(input: z.infer<typeof zUpdateUserSettingsSchema>): Promise<void> {
    if (Object.keys(input).length === 0) {
      throw badRequest('No settings provided')
    }

    await this.ctx.db
      .update(users)
      .set({
        bookmarkClickAction: input.bookmarkClickAction,
        archiveDisplayBehaviour: input.archiveDisplayBehaviour,
        timezone: input.timezone,
        backupsEnabled: input.backupsEnabled,
        backupsFrequency: input.backupsFrequency,
        backupsRetentionDays: input.backupsRetentionDays,
        readerFontSize: input.readerFontSize,
        readerLineHeight: input.readerLineHeight,
        readerFontFamily: input.readerFontFamily,
        autoTaggingEnabled: input.autoTaggingEnabled,
        autoSummarizationEnabled: input.autoSummarizationEnabled,
        tagStyle: input.tagStyle,
        curatedTagIds: input.curatedTagIds,
        inferredTagLang: input.inferredTagLang,
      })
      .where(eq(users.id, this.user.id))
  }

  async updateProfile(input: z.infer<typeof zUpdateUserProfileSchema>): Promise<void> {
    await this.ctx.db.update(users).set({ name: input.name }).where(eq(users.id, this.user.id))
  }

  private validateAvatarAsset(
    asset:
      | {
          id: string
          bookmarkId: string | null
          contentType: string | null
          assetType: string
        }
      | undefined,
  ): NonNullable<typeof asset> {
    if (!asset) {
      throw notFound('Avatar asset not found')
    }
    if (asset.bookmarkId !== null) {
      throw badRequest('Avatar asset must not be attached to a bookmark')
    }
    if (asset.contentType !== null && !asset.contentType.startsWith('image/')) {
      throw badRequest('Avatar asset must be an image')
    }
    if (asset.assetType !== 'avatar' && asset.assetType !== 'unknown') {
      throw badRequest('Avatar asset type is not supported')
    }
    return asset
  }

  async updateAvatar(assetId: string | null): Promise<void> {
    const previousImage = this.user.image ?? null
    const [asset, previousAsset] = await Promise.all([
      assetId !== null
        ? this.ctx.db.query.assets.findFirst({
            where: and(eq(assets.id, assetId), eq(assets.userId, this.user.id)),
            columns: {
              id: true,
              bookmarkId: true,
              contentType: true,
              assetType: true,
            },
          })
        : Promise.resolve(undefined),
      previousImage !== null && previousImage !== assetId
        ? this.ctx.db.query.assets.findFirst({
            where: and(eq(assets.id, previousImage), eq(assets.userId, this.user.id)),
            columns: {
              id: true,
              bookmarkId: true,
            },
          })
        : Promise.resolve(undefined),
    ])

    if (assetId !== null) {
      const validated = this.validateAvatarAsset(asset)
      if (validated.assetType !== 'avatar') {
        await this.ctx.db.update(assets).set({ assetType: 'avatar' }).where(eq(assets.id, validated.id))
      }
    }
    if (previousImage === assetId) {
      return
    }

    const updateUserStmt = this.ctx.db.update(users).set({ image: assetId }).where(eq(users.id, this.user.id))
    if (previousAsset && previousAsset.bookmarkId === null) {
      await this.ctx.db.batch([updateUserStmt, this.ctx.db.delete(assets).where(eq(assets.id, previousAsset.id))])
    } else {
      await updateUserStmt
    }

    this.user.image = assetId

    if (previousAsset && previousAsset.bookmarkId === null) {
      await deleteAsset({
        env: this.ctx.env,
        userId: this.user.id,
        assetId: previousAsset.id,
      }).catch(() => ({}))
    }
  }

  private static buildUrlHostExpr() {
    const slash = sql`'/'`
    const afterHttps = sql`SUBSTR(${bookmarkLinks.url}, 9)`
    const afterHttp = sql`SUBSTR(${bookmarkLinks.url}, 8)`
    return sql<string>`CASE
      WHEN lower(${bookmarkLinks.url}) LIKE 'https://%' THEN
        CASE
          WHEN ${sqlInstr(afterHttps, slash)} > 0 THEN
            SUBSTR(${bookmarkLinks.url}, 9, ${sqlInstr(afterHttps, slash)} - 1)
          ELSE
            ${afterHttps}
        END
      WHEN lower(${bookmarkLinks.url}) LIKE 'http://%' THEN
        CASE
          WHEN ${sqlInstr(afterHttp, slash)} > 0 THEN
            SUBSTR(${bookmarkLinks.url}, 8, ${sqlInstr(afterHttp, slash)} - 1)
          ELSE
            ${afterHttp}
        END
      ELSE
        CASE
          WHEN ${sqlInstr(bookmarkLinks.url, slash)} > 0 THEN
            SUBSTR(${bookmarkLinks.url}, 1, ${sqlInstr(bookmarkLinks.url, slash)} - 1)
          ELSE
            ${bookmarkLinks.url}
        END
    END`
  }

  private static buildDomainExpr() {
    const hostExpr = User.buildUrlHostExpr()
    return sql<string>`CASE
      WHEN lower(${hostExpr}) LIKE 'www.%' THEN SUBSTR(${hostExpr}, 5)
      ELSE ${hostExpr}
    END`
  }

  async getBookmarkCounts(): Promise<ZUserBookmarkCounts> {
    const [res] = await this.ctx.db
      .select({
        numBookmarks: count(),
        numFavorites: sql<number>`COALESCE(SUM(CASE WHEN ${bookmarks.favourited} = 1 THEN 1 ELSE 0 END), 0)`.mapWith(
          Number,
        ),
        numArchived: sql<number>`COALESCE(SUM(CASE WHEN ${bookmarks.archived} = 1 THEN 1 ELSE 0 END), 0)`.mapWith(
          Number,
        ),
      })
      .from(bookmarks)
      .where(eq(bookmarks.userId, this.user.id))

    return {
      numBookmarks: res?.numBookmarks ?? 0,
      numFavorites: res?.numFavorites ?? 0,
      numArchived: res?.numArchived ?? 0,
    }
  }

  async getStorageStats(): Promise<UserStorageStats> {
    const [[{ totalAssetSize, totalAssets }], assetsByType] = await Promise.all([
      this.ctx.db
        .select({
          totalAssetSize: sql<number>`COALESCE(SUM(${assets.size}), 0)`.mapWith(Number),
          totalAssets: count(),
        })
        .from(assets)
        .where(eq(assets.userId, this.user.id)),
      this.ctx.db
        .select({
          type: assets.assetType,
          count: count(),
          totalSize: sql<number>`COALESCE(SUM(${assets.size}), 0)`.mapWith(Number),
        })
        .from(assets)
        .where(eq(assets.userId, this.user.id))
        .groupBy(assets.assetType),
    ])

    const storageQuota = this.user.storageQuota ?? getServerConfig(this.ctx.env).quotas.default.assetSizeBytes

    return {
      totalAssetSize: totalAssetSize ?? 0,
      storageQuota,
      totalAssets: totalAssets ?? 0,
      assetsByType,
    }
  }

  async getStats(): Promise<ZUserStats> {
    const userObj = await this.ctx.db.query.users.findFirst({
      where: eq(users.id, this.user.id),
      columns: { timezone: true },
    })
    const userTimezone = resolveUserTimezone(userObj?.timezone)
    const now = new Date()
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000)

    const topDomainExpr = User.buildDomainExpr()

    const [
      [{ numBookmarks }],
      [{ numFavorites }],
      [{ numArchived }],
      [{ numTags }],
      [{ numLists }],
      [{ numHighlights }],
      bookmarksByType,
      topDomains,
      [{ totalAssetSize }],
      assetsByType,
      [{ thisWeek }],
      [{ thisMonth }],
      [{ thisYear }],
      bookmarkTimestamps,
      tagUsage,
      bookmarksBySource,
    ] = await Promise.all([
      this.ctx.db.select({ numBookmarks: count() }).from(bookmarks).where(eq(bookmarks.userId, this.user.id)),
      this.ctx.db
        .select({ numFavorites: count() })
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, this.user.id), eq(bookmarks.favourited, true))),
      this.ctx.db
        .select({ numArchived: count() })
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, this.user.id), eq(bookmarks.archived, true))),
      this.ctx.db.select({ numTags: count() }).from(bookmarkTags).where(eq(bookmarkTags.userId, this.user.id)),
      this.ctx.db.select({ numLists: count() }).from(bookmarkLists).where(eq(bookmarkLists.userId, this.user.id)),
      this.ctx.db.select({ numHighlights: count() }).from(highlights).where(eq(highlights.userId, this.user.id)),
      this.ctx.db
        .select({ type: bookmarks.type, count: count() })
        .from(bookmarks)
        .where(eq(bookmarks.userId, this.user.id))
        .groupBy(bookmarks.type),
      this.ctx.db
        .select({ domain: topDomainExpr, count: count() })
        .from(bookmarkLinks)
        .innerJoin(bookmarks, eq(bookmarks.id, bookmarkLinks.id))
        .where(eq(bookmarks.userId, this.user.id))
        .groupBy(topDomainExpr)
        .orderBy(desc(count()))
        .limit(10),
      this.ctx.db
        .select({
          totalAssetSize: sql<number>`COALESCE(SUM(${assets.size}), 0)`.mapWith(Number),
        })
        .from(assets)
        .where(eq(assets.userId, this.user.id)),
      this.ctx.db
        .select({
          type: assets.assetType,
          count: count(),
          totalSize: sql<number>`COALESCE(SUM(${assets.size}), 0)`.mapWith(Number),
        })
        .from(assets)
        .where(eq(assets.userId, this.user.id))
        .groupBy(assets.assetType),
      this.ctx.db
        .select({ thisWeek: count() })
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, this.user.id), gte(bookmarks.createdAt, weekAgo))),
      this.ctx.db
        .select({ thisMonth: count() })
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, this.user.id), gte(bookmarks.createdAt, monthAgo))),
      this.ctx.db
        .select({ thisYear: count() })
        .from(bookmarks)
        .where(and(eq(bookmarks.userId, this.user.id), gte(bookmarks.createdAt, yearAgo))),
      this.ctx.db.select({ createdAt: bookmarks.createdAt }).from(bookmarks).where(eq(bookmarks.userId, this.user.id)),
      this.ctx.db
        .select({ name: bookmarkTags.name, count: count() })
        .from(bookmarkTags)
        .innerJoin(tagsOnBookmarks, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
        .where(eq(bookmarkTags.userId, this.user.id))
        .groupBy(bookmarkTags.name)
        .orderBy(desc(count()))
        .limit(10),
      this.ctx.db
        .select({ source: bookmarks.source, count: count() })
        .from(bookmarks)
        .where(eq(bookmarks.userId, this.user.id))
        .groupBy(bookmarks.source)
        .orderBy(desc(count())),
    ])

    const bookmarkTypeMap = { link: 0, text: 0, asset: 0 }
    for (const item of bookmarksByType) {
      if (item.type in bookmarkTypeMap) {
        bookmarkTypeMap[item.type] = item.count
      }
    }

    const hourCounts = Array.from<number>({ length: 24 }).fill(0)
    const dayCounts = Array.from<number>({ length: 7 }).fill(0)
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: userTimezone,
      hour: 'numeric',
      weekday: 'short',
      hourCycle: 'h23',
    })
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

    for (const { createdAt } of bookmarkTimestamps) {
      let hour = 0
      let day = 0
      for (const part of formatter.formatToParts(createdAt)) {
        if (part.type === 'hour') {
          hour = Number(part.value) % 24
        } else if (part.type === 'weekday') {
          day = weekdayNames.indexOf(part.value)
        }
      }
      hourCounts[hour]++
      dayCounts[day]++
    }

    return {
      numBookmarks,
      numFavorites,
      numArchived,
      numTags,
      numLists,
      numHighlights,
      bookmarksByType: bookmarkTypeMap,
      topDomains: topDomains.filter(d => d.domain !== null && d.domain.length > 0),
      totalAssetSize: totalAssetSize || 0,
      assetsByType,
      bookmarkingActivity: {
        thisWeek: thisWeek || 0,
        thisMonth: thisMonth || 0,
        thisYear: thisYear || 0,
        byHour: hourCounts.map((c, hour) => ({ hour, count: c })),
        byDayOfWeek: dayCounts.map((c, day) => ({ day, count: c })),
      },
      tagUsage,
      bookmarksBySource,
    }
  }

  private async getTimezone(): Promise<string> {
    const userObj = await this.ctx.db.query.users.findFirst({
      where: eq(users.id, this.user.id),
      columns: { timezone: true },
    })
    return resolveUserTimezone(userObj?.timezone)
  }

  private yearBounds(year: number, timezone: string) {
    return {
      yearStart: startOfYearInTimeZone(year, timezone),
      yearEnd: startOfYearInTimeZone(year + 1, timezone),
    }
  }

  async hasWrapped(): Promise<boolean> {
    const timezone = await this.getTimezone()
    const { yearStart, yearEnd } = this.yearBounds(WRAPPED_YEAR, timezone)

    const [{ numBookmarks }] = await this.ctx.db
      .select({ numBookmarks: count(bookmarks.id) })
      .from(bookmarks)
      .where(
        and(eq(bookmarks.userId, this.user.id), gte(bookmarks.createdAt, yearStart), lt(bookmarks.createdAt, yearEnd)),
      )

    return numBookmarks >= WRAPPED_MIN_BOOKMARKS
  }

  async getWrappedStats(year: number): Promise<ZWrappedStats> {
    const userTimezone = await this.getTimezone()
    const { yearStart, yearEnd } = this.yearBounds(year, userTimezone)

    const yearFilter = and(
      eq(bookmarks.userId, this.user.id),
      gte(bookmarks.createdAt, yearStart),
      lt(bookmarks.createdAt, yearEnd),
    )

    const domainExpr = User.buildDomainExpr()

    const [
      [{ totalBookmarks }],
      [{ totalFavorites }],
      [{ totalArchived }],
      [{ numTags }],
      [{ numLists }],
      [{ numHighlights }],
      firstBookmarkResult,
      bookmarksByType,
      topDomains,
      topTags,
      bookmarksBySource,
      bookmarkTimestamps,
    ] = await Promise.all([
      this.ctx.db.select({ totalBookmarks: count() }).from(bookmarks).where(yearFilter),
      this.ctx.db
        .select({ totalFavorites: count() })
        .from(bookmarks)
        .where(and(yearFilter, eq(bookmarks.favourited, true))),
      this.ctx.db
        .select({ totalArchived: count() })
        .from(bookmarks)
        .where(and(yearFilter, eq(bookmarks.archived, true))),
      this.ctx.db
        .select({ numTags: count() })
        .from(bookmarkTags)
        .where(
          and(
            eq(bookmarkTags.userId, this.user.id),
            gte(bookmarkTags.createdAt, yearStart),
            lt(bookmarkTags.createdAt, yearEnd),
          ),
        ),
      this.ctx.db
        .select({ numLists: count() })
        .from(bookmarkLists)
        .where(
          and(
            eq(bookmarkLists.userId, this.user.id),
            gte(bookmarkLists.createdAt, yearStart),
            lt(bookmarkLists.createdAt, yearEnd),
          ),
        ),
      this.ctx.db
        .select({ numHighlights: count() })
        .from(highlights)
        .where(
          and(
            eq(highlights.userId, this.user.id),
            gte(highlights.createdAt, yearStart),
            lt(highlights.createdAt, yearEnd),
          ),
        ),
      this.ctx.db
        .select({
          id: bookmarks.id,
          title: bookmarks.title,
          createdAt: bookmarks.createdAt,
          type: bookmarks.type,
        })
        .from(bookmarks)
        .where(yearFilter)
        .orderBy(bookmarks.createdAt)
        .limit(1),
      this.ctx.db
        .select({ type: bookmarks.type, count: count() })
        .from(bookmarks)
        .where(yearFilter)
        .groupBy(bookmarks.type),
      this.ctx.db
        .select({ domain: domainExpr, count: count() })
        .from(bookmarkLinks)
        .innerJoin(bookmarks, eq(bookmarks.id, bookmarkLinks.id))
        .where(yearFilter)
        .groupBy(domainExpr)
        .orderBy(desc(count()))
        .limit(5),
      this.ctx.db
        .select({ name: bookmarkTags.name, count: count() })
        .from(bookmarkTags)
        .innerJoin(tagsOnBookmarks, eq(tagsOnBookmarks.tagId, bookmarkTags.id))
        .innerJoin(bookmarks, eq(bookmarks.id, tagsOnBookmarks.bookmarkId))
        .where(yearFilter)
        .groupBy(bookmarkTags.name)
        .orderBy(desc(count()))
        .limit(5),
      this.ctx.db
        .select({ source: bookmarks.source, count: count() })
        .from(bookmarks)
        .where(yearFilter)
        .groupBy(bookmarks.source)
        .orderBy(desc(count())),
      this.ctx.db.select({ createdAt: bookmarks.createdAt }).from(bookmarks).where(yearFilter),
    ])

    const bookmarkTypeMap = { link: 0, text: 0, asset: 0 }
    for (const item of bookmarksByType) {
      if (item.type in bookmarkTypeMap) {
        bookmarkTypeMap[item.type] = item.count
      }
    }

    const getParts = makeZonedPartsGetter(userTimezone)
    const hourCounts = Array.from<number>({ length: 24 }).fill(0)
    const dayCounts = Array.from<number>({ length: 7 }).fill(0)
    const monthCounts = Array.from<number>({ length: 12 }).fill(0)
    const dateCounts = new Map<string, number>()

    for (const { createdAt } of bookmarkTimestamps) {
      const parts = getParts(new Date(createdAt))
      hourCounts[parts.hour]++
      dayCounts[parts.weekday]++
      monthCounts[parts.month - 1]++
      dateCounts.set(parts.dateKey, (dateCounts.get(parts.dateKey) ?? 0) + 1)
    }

    const peakHour = hourCounts.indexOf(Math.max(...hourCounts))
    const peakDayOfWeek = dayCounts.indexOf(Math.max(...dayCounts))

    const dailyActivity = [...dateCounts.entries()]
      .map(([date, itemCount]) => ({ date, count: itemCount }))
      .sort((a, b) => a.date.localeCompare(b.date))

    let mostActiveDay: { date: string; count: number } | null = null
    for (const day of dailyActivity) {
      if (!mostActiveDay || day.count > mostActiveDay.count) {
        mostActiveDay = day
      }
    }

    const monthlyActivity = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      count: monthCounts[i],
    }))

    const firstBookmark =
      firstBookmarkResult.length > 0
        ? {
            id: firstBookmarkResult[0].id,
            title: firstBookmarkResult[0].title,
            createdAt: firstBookmarkResult[0].createdAt,
            type: firstBookmarkResult[0].type,
          }
        : null

    return {
      year,
      totalBookmarks: totalBookmarks || 0,
      totalFavorites: totalFavorites || 0,
      totalArchived: totalArchived || 0,
      totalHighlights: numHighlights || 0,
      totalTags: numTags || 0,
      totalLists: numLists || 0,
      firstBookmark,
      mostActiveDay,
      topDomains: topDomains.filter(d => d.domain !== null && d.domain.length > 0),
      topTags,
      bookmarksByType: bookmarkTypeMap,
      bookmarksBySource,
      monthlyActivity,
      peakHour,
      peakDayOfWeek,
      hourlyActivity: hourCounts,
      dailyActivity,
      activeDays: dailyActivity.length,
      longestStreak: longestStreak(dailyActivity.map(d => d.date)),
    }
  }

  async isLocalUser(): Promise<boolean> {
    return hasPassword(this.ctx.db, this.user.id)
  }

  async asWhoAmI(): Promise<ZWhoAmI> {
    return {
      id: this.user.id,
      name: this.user.name,
      email: this.user.email,
      image: this.user.image,
      localUser: await this.isLocalUser(),
      role: this.user.role,
    }
  }

  asAdminUser(): ZAdminUser {
    return {
      id: this.user.id,
      name: this.user.name,
      email: this.user.email,
      role: this.user.role,
      bookmarkQuota: this.user.bookmarkQuota,
      storageQuota: this.user.storageQuota,
    }
  }

  async getCurrentStorageUsage(): Promise<number> {
    return QuotaService.getCurrentStorageUsage(this.ctx.db, this.user.id)
  }
}

export const usersService = {
  async list(ctx: AuthedContext): Promise<{ users: ZAdminUser[] }> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'read'))
    const all = await User.getAll(ctx)
    return {
      users: all.map(u => u.asAdminUser()),
    }
  },

  async delete(ctx: AuthedContext, rawInput: { userId: string }): Promise<void> {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    await runWithRequestEventLog('user.delete', ctx, async () => {
      if (rawInput.userId === ctx.user.id) {
        throw badRequest('Cannot delete own account as an admin')
      }
      addLogFields({
        'user.deleted_id': rawInput.userId,
        'user.deleted_by': 'admin',
      })
      await User.deleteAsAdmin(ctx, rawInput.userId)
    })
  },

  async deleteAccount(ctx: AuthedContext, rawInput: { password?: string } = {}): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'readwrite'))
    await runWithRequestEventLog('user.delete', ctx, async () => {
      addLogFields({
        'user.deleted_id': ctx.user.id,
        'user.deleted_by': 'self',
      })
      const user = await User.fromCtx(ctx)
      await user.deleteAccount(rawInput.password)
    })
  },

  async whoami(ctx: AuthedContext): Promise<ZWhoAmI> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.asWhoAmI()
  },

  async bookmarkCounts(ctx: AuthedContext): Promise<ZUserBookmarkCounts> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.getBookmarkCounts()
  },

  async stats(ctx: AuthedContext): Promise<ZUserStats> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.getStats()
  },

  async getStorageStats(ctx: AuthedContext): Promise<UserStorageStats> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.getStorageStats()
  },

  async wrapped(ctx: AuthedContext): Promise<ZWrappedStats> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.getWrappedStats(WRAPPED_YEAR)
  },

  async hasWrapped(ctx: AuthedContext): Promise<boolean> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.hasWrapped()
  },

  async settings(ctx: AuthedContext): Promise<ZUserSettings> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'read'))
    const user = await User.fromCtx(ctx)
    return user.getSettings()
  },

  async updateSettings(ctx: AuthedContext, rawInput: z.input<typeof zUpdateUserSettingsSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'readwrite'))
    const input = parseInput(zUpdateUserSettingsSchema, rawInput)
    const user = await User.fromCtx(ctx)
    await user.updateSettings(input)
  },

  async updateProfile(ctx: AuthedContext, rawInput: z.input<typeof zUpdateUserProfileSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'readwrite'))
    const input = parseInput(zUpdateUserProfileSchema, rawInput)
    const user = await User.fromCtx(ctx)
    await user.updateProfile(input)
  },

  async updateAvatar(ctx: AuthedContext, rawInput: { assetId: string | null }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('users', 'readwrite'))
    const user = await User.fromCtx(ctx)
    await user.updateAvatar(rawInput.assetId)
  },
}

function resolveUserTimezone(timezone: string | null | undefined): string {
  return timezone !== undefined && timezone !== null && timezone.length > 0 ? timezone : 'UTC'
}
