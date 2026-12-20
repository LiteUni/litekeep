import type { AuthedContext, RequestContext } from '../context/context'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { invites, users } from '@liteuni/litekeep-db/schema'
import { getAdminApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import { PASSWORD_MIN_LENGTH, zUserNameSchema } from '@liteuni/litekeep-shared/schemas/users'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { randomHex } from '../auth/crypto'
import { assertAdmin, assertApiKeyScope } from '../auth/scopes'
import { isEmailConfigured, sendInviteEmail } from '../email/email'
import { badRequest, notFound } from '../errors/app-error'
import { enforceRateLimit } from '../rate-limit/rate-limit'
import { User } from './users'
import { parseInput } from './validation'

export const zCreateInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
})

export const zAcceptInviteSchema = z.object({
  token: z.string(),
  name: zUserNameSchema,
  password: z.string().min(PASSWORD_MIN_LENGTH),
})

async function trySendInviteEmail(env: LitekeepEnv, email: string, token: string, inviterName: string): Promise<void> {
  if (!isEmailConfigured(env)) {
    return
  }
  try {
    await sendInviteEmail(env, email, token, inviterName)
  } catch (error) {
    console.error('Failed to send invite email:', error)
  }
}

export const invitesService = {
  async create(ctx: AuthedContext, rawInput: z.input<typeof zCreateInviteSchema>) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))
    const input = parseInput(zCreateInviteSchema, rawInput)

    const existingUser = await ctx.db.query.users.findFirst({
      where: eq(users.email, input.email),
    })
    if (existingUser) {
      throw badRequest('User with this email already exists')
    }

    const existingInvite = await ctx.db.query.invites.findFirst({
      where: eq(invites.email, input.email),
    })
    if (existingInvite) {
      throw badRequest('An active invite for this email already exists')
    }

    const token = randomHex(32)
    const [invite] = await ctx.db
      .insert(invites)
      .values({
        email: input.email,
        token,
        invitedBy: ctx.user.id,
      })
      .returning()

    await trySendInviteEmail(
      ctx.env,
      input.email,
      token,
      ctx.user.name !== undefined && ctx.user.name !== null && ctx.user.name.length > 0
        ? ctx.user.name
        : 'A LiteKeep admin',
    )

    return {
      id: invite.id,
      email: invite.email,
    }
  },

  async list(ctx: AuthedContext) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'read'))
    const dbInvites = await ctx.db.query.invites.findMany({
      with: {
        invitedBy: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
      orderBy: (inv, { desc }) => [desc(inv.createdAt)],
    })

    return { invites: dbInvites }
  },

  async get(ctx: RequestContext, rawInput: { token: string }) {
    await enforceRateLimit(ctx, {
      name: 'invites.get',
      windowMs: 60 * 1000,
      maxRequests: 30,
    })

    const invite = await ctx.db.query.invites.findFirst({
      where: eq(invites.token, rawInput.token),
      columns: { email: true },
    })

    if (!invite) {
      throw notFound('Invite not found or has expired')
    }

    return {
      email: invite.email,
      expired: false,
    }
  },

  async accept(ctx: RequestContext, rawInput: z.input<typeof zAcceptInviteSchema>) {
    await enforceRateLimit(ctx, {
      name: 'invites.accept',
      windowMs: 60 * 1000,
      maxRequests: 10,
    })
    const input = parseInput(zAcceptInviteSchema, rawInput)

    const invite = await ctx.db.query.invites.findFirst({
      where: eq(invites.token, input.token),
    })
    if (!invite) {
      throw notFound('Invite not found or has been used')
    }

    const existingUser = await ctx.db.query.users.findFirst({
      where: eq(users.email, invite.email.toLowerCase()),
    })
    if (existingUser) {
      throw badRequest('User with this email already exists')
    }

    const user = await User.createRaw(
      ctx.db,
      {
        name: input.name,
        email: invite.email,
        password: input.password,
        role: 'user',
        emailVerified: true,
      },
      ctx.env,
    )

    await ctx.db.delete(invites).where(eq(invites.id, invite.id))

    return {
      id: user.id,
      name: user.name,
      email: user.email,
    }
  },

  async revoke(ctx: AuthedContext, rawInput: { inviteId: string }) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))

    const invite = await ctx.db.query.invites.findFirst({
      where: eq(invites.id, rawInput.inviteId),
    })
    if (!invite) {
      throw notFound('Invite not found')
    }

    await ctx.db.delete(invites).where(eq(invites.id, rawInput.inviteId))
    return { success: true }
  },

  async resend(ctx: AuthedContext, rawInput: { inviteId: string }) {
    assertAdmin(ctx)
    assertApiKeyScope(ctx, getAdminApiKeyScope('users', 'readwrite'))

    const invite = await ctx.db.query.invites.findFirst({
      where: eq(invites.id, rawInput.inviteId),
    })
    if (!invite) {
      throw notFound('Invite not found')
    }

    const newToken = randomHex(32)
    await ctx.db.update(invites).set({ token: newToken }).where(eq(invites.id, rawInput.inviteId))

    await trySendInviteEmail(
      ctx.env,
      invite.email,
      newToken,
      ctx.user.name !== undefined && ctx.user.name !== null && ctx.user.name.length > 0
        ? ctx.user.name
        : 'A LiteKeep admin',
    )

    return {
      id: invite.id,
      email: invite.email,
    }
  },
}
