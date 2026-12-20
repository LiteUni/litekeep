import type { AuthedContext } from '../context/context'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import type { zAssetSignedTokenSchema } from '@liteuni/litekeep-shared/schemas/assets'
import type { ZAssetType } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { assets, bookmarkAssets, bookmarkLinks, bookmarks, bookmarkTexts } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zAssetTypesSchema } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { createSignedToken } from '@liteuni/litekeep-shared/signed-tokens'
import { getAssetUrl } from '@liteuni/litekeep-shared/utils/asset-utils'
import { and, asc, count, desc, eq, getTableColumns, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, forbidden, notFound } from '../errors/app-error'
import { deleteAsset, silentDeleteAsset } from '../storage/asset-db'
import {
  isAllowedToAttachAsset,
  isAllowedToDetachAsset,
  mapDBAssetTypeToUserType,
  mapSchemaAssetTypeToDB,
} from '../storage/attachments'
import { BareBookmark } from './bookmarks'
import { parseInput } from './validation'

const listColumns = {
  ...getTableColumns(assets),
  bookmarkTitle: bookmarks.title,
  linkTitle: bookmarkLinks.title,
  linkUrl: bookmarkLinks.url,
  textSourceUrl: bookmarkTexts.sourceUrl,
  assetFileName: bookmarkAssets.fileName,
  assetSourceUrl: bookmarkAssets.sourceUrl,
}

export const zListAssetsSchema = z.object({
  limit: z.number().min(1).max(100).default(20),
  cursor: z.number().nullish(),
  sortBy: z.enum(['size', 'newest']).default('size'),
})

export const zAttachAssetSchema = z.object({
  bookmarkId: z.string(),
  asset: z.object({
    id: z.string(),
    assetType: zAssetTypesSchema,
  }),
})

export const zReplaceAssetSchema = z.object({
  bookmarkId: z.string(),
  oldAssetId: z.string(),
  newAssetId: z.string(),
})

export const zDetachAssetSchema = z.object({
  bookmarkId: z.string(),
  assetId: z.string(),
})

export class Asset {
  protected readonly ctx: AuthedContext
  asset: typeof assets.$inferSelect

  constructor(ctx: AuthedContext, asset: typeof assets.$inferSelect) {
    this.ctx = ctx
    this.asset = asset
  }

  static async fromId(ctx: AuthedContext, id: string): Promise<Asset> {
    const assetDb = await ctx.db.query.assets.findFirst({
      where: eq(assets.id, id),
    })

    if (!assetDb) {
      throw notFound('Asset not found')
    }

    const asset = new Asset(ctx, assetDb)

    if (!(await asset.canUserView())) {
      throw notFound('Asset not found')
    }

    return asset
  }

  static async list(
    ctx: AuthedContext,
    input: {
      limit: number
      cursor: number | null
      sortBy: 'size' | 'newest'
    },
  ) {
    const page = input.cursor ?? 1
    const offset = (page - 1) * input.limit
    const [results, [totals]] = await Promise.all([
      input.sortBy === 'newest'
        ? Asset.listNewest(ctx, input.limit, offset)
        : Asset.listBySize(ctx, input.limit, offset),
      ctx.db
        .select({
          count: count(),
          size: sql<number>`coalesce(sum(${assets.size}), 0)`.mapWith(Number),
        })
        .from(assets)
        .where(eq(assets.userId, ctx.user.id)),
    ])

    return {
      assets: results.map(
        ({ bookmarkTitle, linkTitle, linkUrl, textSourceUrl, assetFileName, assetSourceUrl, ...a }) => ({
          ...a,
          assetType: mapDBAssetTypeToUserType(a.assetType),
          bookmarkTitle:
            [bookmarkTitle?.trim(), linkTitle?.trim(), linkUrl, assetFileName].find(
              (v): v is string => v !== undefined && v !== null && v.length > 0,
            ) ?? null,
          bookmarkUrl: linkUrl ?? textSourceUrl ?? assetSourceUrl ?? null,
        }),
      ),
      nextCursor: page * input.limit < totals.count ? page + 1 : null,
      totalCount: totals.count,
      totalSize: totals.size,
    }
  }

  private static async listBySize(ctx: AuthedContext, limit: number, offset: number) {
    const pageIds = ctx.db
      .select({ id: assets.id })
      .from(assets)
      .where(eq(assets.userId, ctx.user.id))
      .orderBy(desc(assets.size), desc(assets.id))
      .limit(limit)
      .offset(offset)
      .as('page')
    return ctx.db
      .select(listColumns)
      .from(pageIds)
      .innerJoin(assets, eq(assets.id, pageIds.id))
      .leftJoin(bookmarks, eq(assets.bookmarkId, bookmarks.id))
      .leftJoin(bookmarkLinks, eq(assets.bookmarkId, bookmarkLinks.id))
      .leftJoin(bookmarkTexts, eq(assets.bookmarkId, bookmarkTexts.id))
      .leftJoin(bookmarkAssets, eq(assets.bookmarkId, bookmarkAssets.id))
      .orderBy(desc(assets.size), desc(assets.id))
  }

  private static async listNewest(ctx: AuthedContext, limit: number, offset: number) {
    const attached = await ctx.db
      .select(listColumns)
      .from(bookmarks)
      .innerJoin(assets, eq(assets.bookmarkId, bookmarks.id))
      .leftJoin(bookmarkLinks, eq(bookmarkLinks.id, bookmarks.id))
      .leftJoin(bookmarkTexts, eq(bookmarkTexts.id, bookmarks.id))
      .leftJoin(bookmarkAssets, eq(bookmarkAssets.id, bookmarks.id))
      .where(eq(bookmarks.userId, ctx.user.id))
      .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id), asc(assets.id))
      .limit(limit)
      .offset(offset)
    if (attached.length === limit) {
      return attached
    }

    const attachedCount =
      attached.length > 0
        ? offset + attached.length
        : (
            await ctx.db
              .select({ attachedCount: count() })
              .from(bookmarks)
              .innerJoin(assets, eq(assets.bookmarkId, bookmarks.id))
              .where(eq(bookmarks.userId, ctx.user.id))
          )[0].attachedCount
    const unattached = await ctx.db
      .select({
        ...getTableColumns(assets),
        bookmarkTitle: sql<string | null>`null`,
        linkTitle: sql<string | null>`null`,
        linkUrl: sql<string | null>`null`,
        textSourceUrl: sql<string | null>`null`,
        assetFileName: sql<string | null>`null`,
        assetSourceUrl: sql<string | null>`null`,
      })
      .from(assets)
      .where(and(eq(assets.userId, ctx.user.id), isNull(assets.bookmarkId)))
      .orderBy(asc(assets.id))
      .limit(limit - attached.length)
      .offset(Math.max(0, offset - attachedCount))
    return [...attached, ...unattached]
  }

  static async attachAsset(
    ctx: AuthedContext,
    input: {
      bookmarkId: string
      asset: {
        id: string
        assetType: ZAssetType
      }
    },
  ) {
    const [asset] = await Promise.all([
      Asset.fromId(ctx, input.asset.id),
      Asset.ensureBookmarkOwnership(ctx, input.bookmarkId),
    ])
    asset.ensureOwnership()

    if (!isAllowedToAttachAsset(input.asset.assetType)) {
      throw badRequest("You can't attach this type of asset")
    }

    const [updatedAsset] = await ctx.db
      .update(assets)
      .set({
        assetType: mapSchemaAssetTypeToDB(input.asset.assetType),
        bookmarkId: input.bookmarkId,
      })
      .where(and(eq(assets.id, input.asset.id), eq(assets.userId, ctx.user.id)))
      .returning()

    return {
      id: updatedAsset.id,
      assetType: mapDBAssetTypeToUserType(updatedAsset.assetType),
      fileName: updatedAsset.fileName,
    }
  }

  static async replaceAsset(
    ctx: AuthedContext,
    input: {
      bookmarkId: string
      oldAssetId: string
      newAssetId: string
    },
  ): Promise<void> {
    const [oldAsset, newAsset] = await Promise.all([
      Asset.fromId(ctx, input.oldAssetId),
      Asset.fromId(ctx, input.newAssetId),
      Asset.ensureBookmarkOwnership(ctx, input.bookmarkId),
    ])
    oldAsset.ensureOwnership()
    newAsset.ensureOwnership()

    if (!isAllowedToAttachAsset(mapDBAssetTypeToUserType(oldAsset.asset.assetType))) {
      throw badRequest("You can't attach this type of asset")
    }

    await ctx.db.batch([
      ctx.db.delete(assets).where(eq(assets.id, input.oldAssetId)),
      ctx.db
        .update(assets)
        .set({
          bookmarkId: input.bookmarkId,
          assetType: oldAsset.asset.assetType,
        })
        .where(eq(assets.id, input.newAssetId)),
    ])

    await deleteAsset({
      env: ctx.env,
      userId: ctx.user.id,
      assetId: input.oldAssetId,
    }).catch(() => ({}))
  }

  static async detachAsset(
    ctx: AuthedContext,
    input: {
      bookmarkId: string
      assetId: string
    },
  ): Promise<void> {
    const [asset] = await Promise.all([
      Asset.fromId(ctx, input.assetId),
      Asset.ensureBookmarkOwnership(ctx, input.bookmarkId),
    ])

    if (!isAllowedToDetachAsset(mapDBAssetTypeToUserType(asset.asset.assetType))) {
      throw badRequest("You can't detach this type of asset")
    }

    const result = await ctx.db
      .delete(assets)
      .where(and(eq(assets.id, input.assetId), eq(assets.bookmarkId, input.bookmarkId)))
      .returning({ id: assets.id })
    if (result.length === 0) {
      throw notFound('Asset not found')
    }
    await deleteAsset({ env: ctx.env, userId: ctx.user.id, assetId: input.assetId }).catch(() => ({}))
  }

  private static async ensureBookmarkOwnership(ctx: AuthedContext, bookmarkId: string): Promise<void> {
    const bookmark = await BareBookmark.bareFromId(ctx, bookmarkId)
    bookmark.ensureOwnership()
  }

  ensureOwnership(): void {
    if (this.asset.userId !== this.ctx.user.id) {
      throw forbidden('User is not allowed to access resource')
    }
  }

  static async ensureOwnership(ctx: AuthedContext, assetId: string) {
    return (await Asset.fromId(ctx, assetId)).ensureOwnership()
  }

  async canUserView(): Promise<boolean> {
    if (this.asset.userId === this.ctx.user.id) {
      return true
    }

    if (this.asset.assetType === 'avatar') {
      return true
    }

    if (this.asset.bookmarkId !== null && this.asset.bookmarkId.length > 0) {
      try {
        await BareBookmark.bareFromId(this.ctx, this.asset.bookmarkId)
        return true
      } catch (e) {
        if (e instanceof Error && 'code' in e && e.code === 'FORBIDDEN') {
          return false
        }
        throw e
      }
    }

    return false
  }

  async ensureCanView(): Promise<void> {
    if (!(await this.canUserView())) {
      throw notFound('Asset not found')
    }
  }

  getUrl(): string {
    return getAssetUrl(this.asset.id)
  }

  static async getPublicSignedAssetUrl(
    assetId: string,
    assetOwnerId: string,
    expireAt: number,
    env?: LitekeepEnv,
  ): Promise<string> {
    const config = getServerConfig(env)
    const payload: z.infer<typeof zAssetSignedTokenSchema> = {
      assetId,
      userId: assetOwnerId,
    }
    const signedToken = await createSignedToken(payload, config.signingSecret(), expireAt)
    return `${config.publicApiUrl}/public/assets/${assetId}?token=${signedToken}`
  }
}

export const assetsService = {
  async list(ctx: AuthedContext, rawInput: z.input<typeof zListAssetsSchema> = {}) {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'read'))
    const input = parseInput(zListAssetsSchema, rawInput)
    return Asset.list(ctx, {
      limit: input.limit,
      cursor: input.cursor ?? null,
      sortBy: input.sortBy,
    })
  },

  async get(ctx: AuthedContext, rawInput: { assetId: string }) {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'read'))
    const asset = await Asset.fromId(ctx, rawInput.assetId)
    return asset.asset
  },

  async getAssetSignedUrl(ctx: AuthedContext, rawInput: { assetId: string; expiresInMs?: number }) {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'read'))
    const asset = await Asset.fromId(ctx, rawInput.assetId)
    const expireAt = Date.now() + (rawInput.expiresInMs ?? 15 * 60 * 1000)
    return {
      assetId: asset.asset.id,
      signedUrl: await Asset.getPublicSignedAssetUrl(asset.asset.id, asset.asset.userId, expireAt, ctx.env),
      expiresAt: new Date(expireAt),
    }
  },

  async attachAsset(ctx: AuthedContext, rawInput: z.input<typeof zAttachAssetSchema>) {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'readwrite'))
    const input = parseInput(zAttachAssetSchema, rawInput)
    await BareBookmark.bareFromId(ctx, input.bookmarkId).then(b => b.ensureOwnership())
    return Asset.attachAsset(ctx, input)
  },

  async replaceAsset(ctx: AuthedContext, rawInput: z.input<typeof zReplaceAssetSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'readwrite'))
    const input = parseInput(zReplaceAssetSchema, rawInput)
    await BareBookmark.bareFromId(ctx, input.bookmarkId).then(b => b.ensureOwnership())
    await Asset.replaceAsset(ctx, input)
  },

  async detachAsset(ctx: AuthedContext, rawInput: z.input<typeof zDetachAssetSchema>): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'readwrite'))
    const input = parseInput(zDetachAssetSchema, rawInput)
    await BareBookmark.bareFromId(ctx, input.bookmarkId).then(b => b.ensureOwnership())
    await Asset.detachAsset(ctx, input)
  },

  async deleteAssetRecord(ctx: AuthedContext, rawInput: { assetId: string; onlyUnattached?: boolean }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('assets', 'readwrite'))
    const asset = await Asset.fromId(ctx, rawInput.assetId)
    asset.ensureOwnership()

    if (rawInput.onlyUnattached === true && asset.asset.bookmarkId !== null && asset.asset.bookmarkId.length > 0) {
      throw badRequest('Asset is attached to a bookmark')
    }

    const result = await ctx.db
      .delete(assets)
      .where(and(eq(assets.id, rawInput.assetId), eq(assets.userId, ctx.user.id)))
      .returning({ id: assets.id })

    if (result.length === 0) {
      throw notFound('Asset not found')
    }

    await silentDeleteAsset(ctx.env, ctx.user.id, rawInput.assetId)
  },

  async deleteUnattachedAsset(ctx: AuthedContext, rawInput: { assetId: string }): Promise<void> {
    await assetsService.deleteAssetRecord(ctx, {
      assetId: rawInput.assetId,
      onlyUnattached: true,
    })
  },
}
