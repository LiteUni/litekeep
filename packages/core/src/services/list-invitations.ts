import type { AuthedContext } from '../context/context'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { listCollaborators, listInvitations } from '@liteuni/litekeep-db/schema'
import { and, eq } from 'drizzle-orm'
import { isEmailConfigured, sendListInvitationEmail } from '../email/email'
import { badRequest, forbidden, notFound } from '../errors/app-error'

export type ListCollaboratorRole = 'viewer' | 'editor'
export type ListInvitationStatus = 'pending' | 'accepted' | 'declined'

export interface ListInvitationDetails {
  id: string
  listId: string
  userId: string
  role: ListCollaboratorRole
  status: ListInvitationStatus
  invitedAt: Date
  invitedEmail: string | null
  invitedBy: string | null
  listOwnerUserId: string
}

export class ListInvitation {
  readonly ctx: AuthedContext
  invitation: ListInvitationDetails

  private constructor(ctx: AuthedContext, invitation: ListInvitationDetails) {
    this.ctx = ctx
    this.invitation = invitation
  }

  static async fromId(ctx: AuthedContext, invitationId: string): Promise<ListInvitation> {
    const invitation = await ctx.db.query.listInvitations.findFirst({
      where: eq(listInvitations.id, invitationId),
      with: {
        list: {
          columns: {
            userId: true,
          },
        },
      },
    })

    if (!invitation) {
      throw notFound('Invitation not found')
    }

    const isInvitedUser = invitation.userId === ctx.user.id
    const isListOwner = invitation.list.userId === ctx.user.id

    if (!isInvitedUser && !isListOwner) {
      throw notFound('Invitation not found')
    }

    return new ListInvitation(ctx, {
      id: invitation.id,
      listId: invitation.listId,
      userId: invitation.userId,
      role: invitation.role,
      status: invitation.status,
      invitedAt: invitation.invitedAt,
      invitedEmail: invitation.invitedEmail,
      invitedBy: invitation.invitedBy,
      listOwnerUserId: invitation.list.userId,
    })
  }

  ensureIsInvitedUser(): void {
    if (this.invitation.userId !== this.ctx.user.id) {
      throw forbidden('Only the invited user can perform this action')
    }
  }

  ensureIsListOwner(): void {
    if (this.invitation.listOwnerUserId !== this.ctx.user.id) {
      throw forbidden('Only the list owner can perform this action')
    }
  }

  async accept(): Promise<void> {
    this.ensureIsInvitedUser()

    if (this.invitation.status !== 'pending') {
      throw badRequest('Only pending invitations can be accepted')
    }

    await this.ctx.db.batch([
      this.ctx.db.delete(listInvitations).where(eq(listInvitations.id, this.invitation.id)),
      this.ctx.db
        .insert(listCollaborators)
        .values({
          listId: this.invitation.listId,
          userId: this.invitation.userId,
          role: this.invitation.role,
          addedBy: this.invitation.invitedBy,
        })
        .onConflictDoNothing(),
    ])
  }

  async decline(): Promise<void> {
    this.ensureIsInvitedUser()

    if (this.invitation.status !== 'pending') {
      throw badRequest('Only pending invitations can be declined')
    }

    await this.ctx.db
      .update(listInvitations)
      .set({ status: 'declined' })
      .where(eq(listInvitations.id, this.invitation.id))
  }

  async revoke(): Promise<void> {
    this.ensureIsListOwner()

    await this.ctx.db.delete(listInvitations).where(eq(listInvitations.id, this.invitation.id))
  }

  static async inviteByEmail(
    ctx: AuthedContext,
    params: {
      email: string
      role: ListCollaboratorRole
      listId: string
      listName: string
      listType: 'manual' | 'smart'
      listOwnerId: string
      inviterUserId: string
      inviterName: string | null
    },
  ): Promise<string> {
    const { email, role, listId, listName, listType, listOwnerId, inviterUserId, inviterName } = params

    const user = await ctx.db.query.users.findFirst({
      where: (u, { eq: eqOp }) => eqOp(u.email, email),
    })

    if (!user) {
      throw notFound('No user found with that email address')
    }

    if (user.id === listOwnerId) {
      throw badRequest('Cannot add the list owner as a collaborator')
    }

    if (listType !== 'manual') {
      throw badRequest('Only manual lists can have collaborators')
    }

    const existingCollaborator = await ctx.db.query.listCollaborators.findFirst({
      where: and(eq(listCollaborators.listId, listId), eq(listCollaborators.userId, user.id)),
    })

    if (existingCollaborator) {
      throw badRequest('User is already a collaborator on this list')
    }

    const existingInvitation = await ctx.db.query.listInvitations.findFirst({
      where: and(eq(listInvitations.listId, listId), eq(listInvitations.userId, user.id)),
    })

    if (existingInvitation) {
      if (existingInvitation.status === 'pending') {
        throw badRequest('User already has a pending invitation for this list')
      }
      if (existingInvitation.status === 'declined') {
        await ctx.db
          .update(listInvitations)
          .set({
            status: 'pending',
            role,
            invitedAt: new Date(),
            invitedEmail: email,
            invitedBy: inviterUserId,
          })
          .where(eq(listInvitations.id, existingInvitation.id))

        await ListInvitation.sendInvitationEmail({
          env: ctx.env,
          email,
          inviterName,
          listName,
          listId,
        })
        return existingInvitation.id
      }
    }

    const [created] = await ctx.db
      .insert(listInvitations)
      .values({
        listId,
        userId: user.id,
        role,
        status: 'pending',
        invitedEmail: email,
        invitedBy: inviterUserId,
      })
      .returning({ id: listInvitations.id })

    await ListInvitation.sendInvitationEmail({
      env: ctx.env,
      email,
      inviterName,
      listName,
      listId,
    })

    return created.id
  }

  static async pendingForUser(ctx: AuthedContext) {
    const invitations = await ctx.db.query.listInvitations.findMany({
      where: and(eq(listInvitations.userId, ctx.user.id), eq(listInvitations.status, 'pending')),
      with: {
        list: {
          columns: {
            id: true,
            name: true,
            icon: true,
            description: true,
            rssToken: false,
          },
          with: {
            user: {
              columns: {
                id: true,
                name: true,
                email: true,
              },
            },
          },
        },
      },
    })

    return invitations.map(inv => ({
      id: inv.id,
      listId: inv.listId,
      role: inv.role,
      invitedAt: inv.invitedAt,
      list: {
        id: inv.list.id,
        name: inv.list.name,
        icon: inv.list.icon,
        description: inv.list.description,
        owner:
          inv.list.user !== null && inv.list.user !== undefined
            ? {
                id: inv.list.user.id,
                name: inv.list.user.name,
                email: inv.list.user.email,
              }
            : null,
      },
    }))
  }

  static async invitationsForList(ctx: AuthedContext, params: { listId: string }) {
    const invitations = await ctx.db.query.listInvitations.findMany({
      where: eq(listInvitations.listId, params.listId),
      with: {
        user: {
          columns: {
            id: true,
            name: true,
            email: true,
          },
        },
      },
    })

    return invitations.map(invitation => ({
      id: invitation.id,
      listId: invitation.listId,
      userId: invitation.userId,
      role: invitation.role,
      status: invitation.status,
      invitedAt: invitation.invitedAt,
      addedAt: invitation.invitedAt,
      user: {
        id: invitation.user.id,
        // Mask the invited user's real name until they accept
        name: 'Pending User',
        email: invitation.user.email || '',
        image: null,
      },
    }))
  }

  static async sendInvitationEmail(params: {
    env: LitekeepEnv
    email: string
    inviterName: string | null
    listName: string
    listId: string
  }): Promise<void> {
    if (!isEmailConfigured(params.env)) {
      return
    }
    try {
      await sendListInvitationEmail(
        params.env,
        params.email,
        params.inviterName !== null && params.inviterName.length > 0 ? params.inviterName : 'A user',
        params.listName,
        params.listId,
      )
    } catch (error) {
      console.error('Failed to send list invitation email:', error)
    }
  }
}
