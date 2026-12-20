import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { assets, bookmarks } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { QuotaApproved } from '@liteuni/litekeep-shared/storage-quota'
import { count, eq, sql } from 'drizzle-orm'
import { AppError } from '../errors/app-error'

export type BookmarkQuotaCheckResult = { result: true } | { result: false; reason: string }

export class StorageQuotaError extends AppError {
  readonly quota: number
  readonly currentUsage: number
  readonly attemptedSize: number

  constructor(message: string, quota: number, currentUsage: number, attemptedSize: number) {
    super('FORBIDDEN', message, { status: 403 })
    this.name = 'StorageQuotaError'
    this.quota = quota
    this.currentUsage = currentUsage
    this.attemptedSize = attemptedSize
  }
}

export class QuotaService {
  static async canCreateBookmark(db: DB, userId: string, env?: LitekeepEnv): Promise<BookmarkQuotaCheckResult> {
    const user = await db.query.users.findFirst({
      where: (u, { eq: eqOp }) => eqOp(u.id, userId),
      columns: {
        bookmarkQuota: true,
      },
    })
    if (!user) {
      return { result: false, reason: 'User not found' }
    }

    const effectiveQuota = user.bookmarkQuota ?? getServerConfig(env).quotas.default.bookmarkLimit
    if (effectiveQuota === null) {
      return { result: true }
    }

    const [bookmarkCount] = await db.select({ value: count() }).from(bookmarks).where(eq(bookmarks.userId, userId))

    if (bookmarkCount.value >= effectiveQuota) {
      return {
        result: false,
        reason: `Bookmark quota exceeded (${bookmarkCount.value}/${effectiveQuota})`,
      }
    }
    return { result: true }
  }

  static async checkStorageQuota(
    db: DB,
    userId: string,
    newAssetSize: number,
    env?: LitekeepEnv,
  ): Promise<QuotaApproved> {
    const user = await db.query.users.findFirst({
      where: (u, { eq: eqOp }) => eqOp(u.id, userId),
      columns: {
        storageQuota: true,
      },
    })
    if (!user) {
      throw new Error('User not found')
    }

    const effectiveQuota = user.storageQuota ?? getServerConfig(env).quotas.default.assetSizeBytes
    if (effectiveQuota === null) {
      return QuotaApproved._create(userId, newAssetSize)
    }

    const currentUsage = await QuotaService.getCurrentStorageUsage(db, userId)

    if (currentUsage + newAssetSize > effectiveQuota) {
      throw new StorageQuotaError(
        `Storage quota exceeded (${currentUsage + newAssetSize}/${effectiveQuota} bytes)`,
        effectiveQuota,
        currentUsage,
        newAssetSize,
      )
    }

    return QuotaApproved._create(userId, newAssetSize)
  }

  static async getCurrentStorageUsage(db: DB, userId: string): Promise<number> {
    const [result] = await db
      .select({
        totalSize: sql<number>`coalesce(sum(${assets.size}), 0)`,
      })
      .from(assets)
      .where(eq(assets.userId, userId))

    return result?.totalSize ?? 0
  }
}

export { QuotaApproved }
