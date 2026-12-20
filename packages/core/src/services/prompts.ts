import type { AuthedContext } from '../context/context'
import type { ZPrompt } from '@liteuni/litekeep-shared/schemas/prompts'
import type { z } from 'zod'
import { customPrompts } from '@liteuni/litekeep-db/schema'
import { getApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zNewPromptSchema, zUpdatePromptSchema } from '@liteuni/litekeep-shared/schemas/prompts'
import { and, eq } from 'drizzle-orm'
import { assertApiKeyScope } from '../auth/scopes'
import { forbidden, notFound } from '../errors/app-error'
import { parseInput } from './validation'

async function ensurePromptOwnership(ctx: AuthedContext, promptId: string): Promise<void> {
  const prompt = await ctx.db.query.customPrompts.findFirst({
    where: eq(customPrompts.id, promptId),
    columns: { userId: true },
  })
  if (!prompt) {
    throw notFound('Prompt not found')
  }
  if (prompt.userId !== ctx.user.id) {
    throw forbidden('User is not allowed to access resource')
  }
}

export const promptsService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zNewPromptSchema>): Promise<ZPrompt> {
    assertApiKeyScope(ctx, getApiKeyScope('prompts', 'readwrite'))
    const input = parseInput(zNewPromptSchema, rawInput)
    const [res] = await ctx.db
      .insert(customPrompts)
      .values({
        text: input.text,
        appliesTo: input.appliesTo,
        userId: ctx.user.id,
        enabled: true,
      })
      .returning()
    return res
  },

  async update(ctx: AuthedContext, rawInput: z.input<typeof zUpdatePromptSchema>): Promise<ZPrompt> {
    assertApiKeyScope(ctx, getApiKeyScope('prompts', 'readwrite'))
    const input = parseInput(zUpdatePromptSchema, rawInput)
    await ensurePromptOwnership(ctx, input.promptId)

    const res = await ctx.db
      .update(customPrompts)
      .set({
        text: input.text,
        appliesTo: input.appliesTo,
        enabled: input.enabled,
      })
      .where(and(eq(customPrompts.userId, ctx.user.id), eq(customPrompts.id, input.promptId)))
      .returning()
    if (res.length === 0) {
      throw notFound('Prompt not found')
    }
    return res[0]
  },

  async list(ctx: AuthedContext): Promise<ZPrompt[]> {
    assertApiKeyScope(ctx, getApiKeyScope('prompts', 'read'))
    return ctx.db.query.customPrompts.findMany({
      where: eq(customPrompts.userId, ctx.user.id),
    })
  },

  async delete(ctx: AuthedContext, rawInput: { promptId: string }): Promise<void> {
    assertApiKeyScope(ctx, getApiKeyScope('prompts', 'readwrite'))
    await ensurePromptOwnership(ctx, rawInput.promptId)
    const res = await ctx.db
      .delete(customPrompts)
      .where(and(eq(customPrompts.userId, ctx.user.id), eq(customPrompts.id, rawInput.promptId)))
      .returning({ id: customPrompts.id })
    if (res.length === 0) {
      throw notFound('Prompt not found')
    }
  },
}
