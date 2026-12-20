import type { AuthedContext } from '../context/context'
import type { ZBackup } from '@liteuni/litekeep-shared/schemas/backups'
import { assets, backupsTable } from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { and, desc, eq, lt } from 'drizzle-orm'
import { assertApiKeyScope } from '../auth/scopes'
import { forbidden, notFound } from '../errors/app-error'
import { BackupQueue } from '../queues/queues'
import { deleteAsset } from '../storage/asset-db'

export class Backup {
  readonly ctx: AuthedContext
  backup: typeof backupsTable.$inferSelect

  private constructor(ctx: AuthedContext, backup: typeof backupsTable.$inferSelect) {
    this.ctx = ctx
    this.backup = backup
  }

  static async fromId(ctx: AuthedContext, backupId: string): Promise<Backup> {
    const backup = await ctx.db.query.backupsTable.findFirst({
      where: eq(backupsTable.id, backupId),
    })

    if (!backup) {
      throw notFound('Backup not found')
    }

    if (backup.userId !== ctx.user.id) {
      throw forbidden('User is not allowed to access resource')
    }

    return new Backup(ctx, backup)
  }

  private static fromData(ctx: AuthedContext, backupData: typeof backupsTable.$inferSelect): Backup {
    return new Backup(ctx, backupData)
  }

  static async getAll(ctx: AuthedContext): Promise<Backup[]> {
    const backups = await ctx.db.query.backupsTable.findMany({
      where: eq(backupsTable.userId, ctx.user.id),
      orderBy: [desc(backupsTable.createdAt)],
    })

    return backups.map(b => Backup.fromData(ctx, b))
  }

  static async create(ctx: AuthedContext): Promise<Backup> {
    const [backup] = await ctx.db
      .insert(backupsTable)
      .values({
        userId: ctx.user.id,
        size: 0,
        bookmarkCount: 0,
        status: 'pending',
      })
      .returning()

    return new Backup(ctx, backup)
  }

  async triggerBackgroundJob({
    delayMs,
    idempotencyKey,
  }: { delayMs?: number; idempotencyKey?: string } = {}): Promise<void> {
    await BackupQueue.enqueue(
      this.ctx.env,
      {
        userId: this.ctx.user.id,
        backupId: this.backup.id,
      },
      {
        delayMs,
        idempotencyKey,
      },
    )
  }

  async update(
    data: Partial<{
      size: number
      bookmarkCount: number
      status: 'pending' | 'success' | 'failure'
      assetId: string | null
      errorMessage: string | null
    }>,
  ): Promise<void> {
    await this.ctx.db
      .update(backupsTable)
      .set(data)
      .where(and(eq(backupsTable.id, this.backup.id), eq(backupsTable.userId, this.ctx.user.id)))

    this.backup = { ...this.backup, ...data }
  }

  async delete(): Promise<void> {
    const assetId = this.backup.assetId
    if (assetId !== null && assetId.length > 0) {
      await deleteAsset({
        env: this.ctx.env,
        userId: this.ctx.user.id,
        assetId,
      })
    }

    const deleteBackupStmt = this.ctx.db
      .delete(backupsTable)
      .where(and(eq(backupsTable.id, this.backup.id), eq(backupsTable.userId, this.ctx.user.id)))

    if (assetId !== null && assetId.length > 0) {
      await this.ctx.db.batch([
        this.ctx.db.delete(assets).where(and(eq(assets.id, assetId), eq(assets.userId, this.ctx.user.id))),
        deleteBackupStmt,
      ])
    } else {
      await deleteBackupStmt
    }
  }

  static async findOldBackups(ctx: AuthedContext, retentionDays: number): Promise<Backup[]> {
    const cutoffDate = new Date()
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays)

    const oldBackups = await ctx.db.query.backupsTable.findMany({
      where: and(eq(backupsTable.userId, ctx.user.id), lt(backupsTable.createdAt, cutoffDate)),
    })

    return oldBackups.map(backup => Backup.fromData(ctx, backup))
  }

  asPublic(): ZBackup {
    return this.backup
  }

  get id(): string {
    return this.backup.id
  }

  get assetId(): string | null {
    return this.backup.assetId
  }
}

export const backupsService = {
  async list(ctx: AuthedContext): Promise<{ backups: ZBackup[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('backups', 'read'))
    const backups = await Backup.getAll(ctx)
    return { backups: backups.map(b => b.asPublic()) }
  },

  async get(ctx: AuthedContext, rawInput: { backupId: string }): Promise<ZBackup> {
    assertApiKeyScope(ctx, getApiKeyScope('backups', 'read'))
    const backup = await Backup.fromId(ctx, rawInput.backupId)
    return backup.asPublic()
  },

  async delete(ctx: AuthedContext, rawInput: { backupId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('backups', 'readwrite'))
    const backup = await Backup.fromId(ctx, rawInput.backupId)
    await backup.delete()
  },

  async triggerBackup(ctx: AuthedContext): Promise<ZBackup> {
    assertApiKeyScope(ctx, getApiKeyScope('backups', 'readwrite'))
    const backup = await Backup.create(ctx)
    await backup.triggerBackgroundJob()
    return backup.asPublic()
  },
}
