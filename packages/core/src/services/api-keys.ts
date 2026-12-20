import type { AuthedContext, RequestContext } from '../context/context'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { isUniqueConstraintError } from '@liteuni/litekeep-db'
import { apiKeys } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { API_KEY_FULL_ACCESS_SCOPE, zApiKeyScopesSchema } from '@liteuni/litekeep-shared/schemas/api-keys'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { authenticateApiKey, generateApiKey, regenerateApiKey } from '../auth/api-keys'
import { validatePassword } from '../auth/passwords'
import { assertSessionOnly } from '../auth/scopes'
import { badRequest, forbidden, notFound, unauthorized } from '../errors/app-error'
import { addLogFields, logEvent, runWithRequestEventLog } from '../events/index'
import { enforceRateLimit } from '../rate-limit/rate-limit'
import { parseInput } from './validation'

export const zCreateApiKeyInputSchema = z.object({
  name: z.string(),
  scopes: zApiKeyScopesSchema.default([API_KEY_FULL_ACCESS_SCOPE]),
})

export const zExchangeApiKeyInputSchema = z.object({
  keyName: z.string(),
  email: z.string(),
  password: z.string(),
  scopes: zApiKeyScopesSchema.default([API_KEY_FULL_ACCESS_SCOPE]),
})

export interface CreatedApiKey {
  id: string
  name: string
  key: string
  createdAt: Date
  scopes: ZApiKeyScope[]
}

export interface ApiKeySummary {
  id: string
  name: string
  createdAt: Date
  keyId: string
  scopes: ZApiKeyScope[]
}

export const apiKeysService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zCreateApiKeyInputSchema>): Promise<CreatedApiKey> {
    assertSessionOnly(ctx)
    const input = parseInput(zCreateApiKeyInputSchema, rawInput)
    return runWithRequestEventLog('apiKey.create', ctx, async () => {
      try {
        const res = await generateApiKey(input.name, ctx.user.id, ctx.db, input.scopes)
        addLogFields({
          'apiKey.id': res.id,
          'apiKey.scopes': res.scopes,
        })
        return res
      } catch (e) {
        if (isUniqueConstraintError(e)) {
          throw badRequest('There is already an API key with that name')
        }
        throw e
      }
    })
  },

  async regenerate(ctx: AuthedContext, rawInput: { id: string }): Promise<CreatedApiKey> {
    assertSessionOnly(ctx)
    const res = await ctx.db.query.apiKeys.findFirst({
      where: and(eq(apiKeys.id, rawInput.id), eq(apiKeys.userId, ctx.user.id)),
    })
    if (!res) {
      throw notFound('API key not found')
    }
    const key = await regenerateApiKey(rawInput.id, ctx.user.id, ctx.db)
    return {
      id: res.id,
      name: res.name,
      key,
      createdAt: res.createdAt,
      scopes: res.scopes,
    }
  },

  async revoke(ctx: AuthedContext, rawInput: { id: string }): Promise<void> {
    await runWithRequestEventLog('apiKey.revoke', ctx, async () => {
      addLogFields({ 'apiKey.id': rawInput.id })
      if (ctx.auth?.type === 'apiKey') {
        const key = await ctx.db.query.apiKeys.findFirst({
          where: and(eq(apiKeys.id, rawInput.id), eq(apiKeys.userId, ctx.user.id)),
          columns: { keyId: true },
        })
        if (key?.keyId !== ctx.auth.keyId) {
          throw forbidden('API keys can only revoke themselves')
        }
      }
      await ctx.db.delete(apiKeys).where(and(eq(apiKeys.id, rawInput.id), eq(apiKeys.userId, ctx.user.id)))
    })
  },

  async list(ctx: AuthedContext): Promise<{ keys: ApiKeySummary[] }> {
    assertSessionOnly(ctx)
    const res = await ctx.db.query.apiKeys.findMany({
      where: eq(apiKeys.userId, ctx.user.id),
      columns: {
        id: true,
        name: true,
        createdAt: true,
        keyId: true,
        scopes: true,
      },
    })
    return { keys: res }
  },

  async exchange(ctx: RequestContext, rawInput: z.input<typeof zExchangeApiKeyInputSchema>): Promise<CreatedApiKey> {
    const input = parseInput(zExchangeApiKeyInputSchema, rawInput)
    await enforceRateLimit(ctx, {
      name: 'apiKeys.exchange',
      windowMs: 60 * 1000,
      maxRequests: 10,
    })

    if (getServerConfig(ctx.env).auth.disablePasswordAuth) {
      throw forbidden('Password authentication is currently disabled')
    }

    return runWithRequestEventLog('apiKey.create', ctx, async () => {
      let user
      try {
        user = await validatePassword(input.email, input.password, ctx.db, ctx.env)
      } catch (e) {
        logEvent('user.login_failed', {
          'login.method': 'credentials',
          'login.failure_reason': e instanceof Error ? e.message : 'unknown',
        })
        throw unauthorized()
      }

      if (getServerConfig(ctx.env).auth.emailVerificationRequired && !user.emailVerified) {
        throw forbidden('Email verification is required')
      }

      try {
        const res = await generateApiKey(input.keyName, user.id, ctx.db, input.scopes)
        addLogFields({
          'user.id': user.id,
          'apiKey.id': res.id,
          'apiKey.scopes': res.scopes,
        })
        return res
      } catch (e) {
        if (isUniqueConstraintError(e)) {
          throw badRequest('There is already an API key with that name')
        }
        throw e
      }
    })
  },

  async validate(ctx: RequestContext, rawInput: { apiKey: string }): Promise<{ success: boolean }> {
    await enforceRateLimit(ctx, {
      name: 'apiKeys.validate',
      windowMs: 60 * 1000,
      maxRequests: 10,
    })
    try {
      await authenticateApiKey(rawInput.apiKey, ctx.db, ctx.env)
      return { success: true }
    } catch {
      throw unauthorized()
    }
  },
}
