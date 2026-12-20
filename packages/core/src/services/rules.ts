import type { AuthedContext } from '../context/context'
import type { RuleEngineAction, RuleEngineCondition, RuleEngineRule } from '@liteuni/litekeep-shared/schemas/rules'
import type { z } from 'zod'
import { bookmarkTags, ruleEngineActionsTable, ruleEngineRulesTable } from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import {
  zNewRuleEngineRuleSchema,
  zRuleEngineActionSchema,
  zRuleEngineConditionSchema,
  zRuleEngineRuleEventSchema,
  zUpdateRuleEngineRuleSchema,
} from '@liteuni/litekeep-shared/schemas/rules'
import { and, eq, inArray } from 'drizzle-orm'
import { assertApiKeyScope } from '../auth/scopes'
import { badRequest, notFound } from '../errors/app-error'
import { List } from './lists'
import { parseInput } from './validation'

function collectConditionTagIds(condition: RuleEngineCondition): string[] {
  if (condition.type === 'hasTag') {
    return [condition.tagId]
  }
  if (condition.type === 'and' || condition.type === 'or') {
    return condition.conditions.flatMap(collectConditionTagIds)
  }
  return []
}

async function ensureTagListOwnership(ctx: AuthedContext, input: Omit<RuleEngineRule, 'id'>): Promise<void> {
  const tagIds = [
    ...(input.event.type === 'tagAdded' || input.event.type === 'tagRemoved' ? [input.event.tagId] : []),
    ...collectConditionTagIds(input.condition),
    ...input.actions.flatMap(a => (a.type === 'addTag' || a.type === 'removeTag' ? [a.tagId] : [])),
  ]

  const listIds = [
    ...(input.event.type === 'addedToList' || input.event.type === 'removedFromList' ? input.event.listIds : []),
    ...input.actions.flatMap(a => (a.type === 'addToList' || a.type === 'removeFromList' ? [a.listId] : [])),
  ]

  const validateTags = async () => {
    if (tagIds.length === 0) {
      return
    }
    const userTags = await ctx.db.query.bookmarkTags.findMany({
      where: and(eq(bookmarkTags.userId, ctx.user.id), inArray(bookmarkTags.id, tagIds)),
      columns: { id: true },
    })
    const ownedTagIds = new Set(userTags.map(t => t.id))
    if (tagIds.some(t => !ownedTagIds.has(t))) {
      throw notFound('Tag not found')
    }
  }

  await Promise.all([validateTags(), Promise.all(listIds.map(async listId => List.fromId(ctx, listId)))])
}

export class RuleEngineRuleModel {
  readonly ctx: AuthedContext
  rule: RuleEngineRule

  private constructor(ctx: AuthedContext, rule: RuleEngineRule) {
    this.ctx = ctx
    this.rule = rule
  }

  private static deserialize(rawRule: {
    id: string
    name: string
    description: string | null
    enabled: boolean
    event: string
    condition: string
    actions: { id: string; action: string }[]
  }): RuleEngineRule {
    return {
      id: rawRule.id,
      name: rawRule.name,
      description: rawRule.description,
      enabled: rawRule.enabled,
      event: zRuleEngineRuleEventSchema.parse(JSON.parse(rawRule.event)),
      condition: zRuleEngineConditionSchema.parse(JSON.parse(rawRule.condition)),
      actions: rawRule.actions.map(a => zRuleEngineActionSchema.parse(JSON.parse(a.action))),
    }
  }

  static async fromId(ctx: AuthedContext, id: string): Promise<RuleEngineRuleModel> {
    const ruleData = await ctx.db.query.ruleEngineRulesTable.findFirst({
      where: and(eq(ruleEngineRulesTable.id, id), eq(ruleEngineRulesTable.userId, ctx.user.id)),
      with: {
        actions: true,
      },
    })

    if (!ruleData) {
      throw notFound('Rule not found')
    }

    return new RuleEngineRuleModel(ctx, RuleEngineRuleModel.deserialize(ruleData))
  }

  static async create(
    ctx: AuthedContext,
    input: z.infer<typeof zNewRuleEngineRuleSchema>,
  ): Promise<RuleEngineRuleModel> {
    const ruleId = globalThis.crypto.randomUUID()
    const insertRuleStmt = ctx.db.insert(ruleEngineRulesTable).values({
      id: ruleId,
      name: input.name,
      description: input.description,
      enabled: input.enabled,
      event: JSON.stringify(input.event),
      condition: JSON.stringify(input.condition),
      userId: ctx.user.id,
    })

    if (input.actions.length > 0) {
      await ctx.db.batch([
        insertRuleStmt,
        ctx.db.insert(ruleEngineActionsTable).values(
          input.actions.map((action: RuleEngineAction) => ({
            userId: ctx.user.id,
            ruleId,
            action: JSON.stringify(action),
          })),
        ),
      ])
    } else {
      await insertRuleStmt
    }

    return RuleEngineRuleModel.fromId(ctx, ruleId)
  }

  async update(input: z.infer<typeof zUpdateRuleEngineRuleSchema>): Promise<void> {
    if (this.rule.id !== input.id) {
      throw badRequest('ID mismatch')
    }

    const existing = await this.ctx.db.query.ruleEngineRulesTable.findFirst({
      where: and(eq(ruleEngineRulesTable.id, this.rule.id), eq(ruleEngineRulesTable.userId, this.ctx.user.id)),
      columns: { id: true },
    })
    if (!existing) {
      throw notFound('Rule not found')
    }

    const updateRuleStmt = this.ctx.db
      .update(ruleEngineRulesTable)
      .set({
        name: input.name,
        description: input.description,
        enabled: input.enabled,
        event: JSON.stringify(input.event),
        condition: JSON.stringify(input.condition),
      })
      .where(and(eq(ruleEngineRulesTable.id, this.rule.id), eq(ruleEngineRulesTable.userId, this.ctx.user.id)))

    if (input.actions.length > 0) {
      await this.ctx.db.batch([
        updateRuleStmt,
        this.ctx.db.delete(ruleEngineActionsTable).where(eq(ruleEngineActionsTable.ruleId, input.id)),
        this.ctx.db.insert(ruleEngineActionsTable).values(
          input.actions.map((action: RuleEngineAction) => ({
            userId: this.ctx.user.id,
            ruleId: input.id,
            action: JSON.stringify(action),
          })),
        ),
      ])
    } else {
      await updateRuleStmt
    }

    this.rule = (await RuleEngineRuleModel.fromId(this.ctx, this.rule.id)).rule
  }

  async delete(): Promise<void> {
    const result = await this.ctx.db
      .delete(ruleEngineRulesTable)
      .where(and(eq(ruleEngineRulesTable.id, this.rule.id), eq(ruleEngineRulesTable.userId, this.ctx.user.id)))
      .returning({ id: ruleEngineRulesTable.id })

    if (result.length === 0) {
      throw notFound('Rule not found')
    }
  }

  static async getAll(ctx: AuthedContext): Promise<RuleEngineRuleModel[]> {
    const rulesData = await ctx.db.query.ruleEngineRulesTable.findMany({
      where: eq(ruleEngineRulesTable.userId, ctx.user.id),
      with: {
        actions: true,
      },
    })

    return rulesData.map(rule => new RuleEngineRuleModel(ctx, RuleEngineRuleModel.deserialize(rule)))
  }
}

export const rulesService = {
  async list(ctx: AuthedContext): Promise<{ rules: RuleEngineRule[] }> {
    assertApiKeyScope(ctx, getApiKeyScope('rules', 'read'))
    const rules = await RuleEngineRuleModel.getAll(ctx)
    return { rules: rules.map(r => r.rule) }
  },

  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewRuleEngineRuleSchema>): Promise<RuleEngineRule> {
    assertApiKeyScope(ctx, getApiKeyScope('rules', 'readwrite'))
    const input = parseInput(zNewRuleEngineRuleSchema, rawInput)
    await ensureTagListOwnership(ctx, input)
    const created = await RuleEngineRuleModel.create(ctx, input)
    return created.rule
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdateRuleEngineRuleSchema>): Promise<RuleEngineRule> {
    assertApiKeyScope(ctx, getApiKeyScope('rules', 'readwrite'))
    const input = parseInput(zUpdateRuleEngineRuleSchema, rawInput)
    const [existing] = await Promise.all([
      RuleEngineRuleModel.fromId(ctx, input.id),
      ensureTagListOwnership(ctx, input),
    ])
    await existing.update(input)
    return existing.rule
  },

  async delete(ctx: AuthedContext, rawInput: { id: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('rules', 'readwrite'))
    const existing = await RuleEngineRuleModel.fromId(ctx, rawInput.id)
    await existing.delete()
  },
}
