import type { CustomTestContext } from '../test-utils'
import { invites, users } from '@liteuni/litekeep-db/schema'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendInviteEmail } from '../../src/email/email'
import { invitesService } from '../../src/services/index'
import { buildTestContext, createTestUser, defaultBeforeEach } from '../test-utils'

vi.mock('@liteuni/litekeep-shared/config', async original => {
  const mod = await original<typeof import('@liteuni/litekeep-shared/config')>()
  return {
    ...mod,
    default: {
      ...mod.default,
      email: {
        smtp: {
          host: 'test-smtp.example.com',
          port: 587,
          secure: false,
          user: 'test@example.com',
          password: 'test-password',
          from: 'test@example.com',
        },
      },
    },
  }
})

vi.mock('../../src/email/email', async original => {
  const mod = await original<typeof import('../../src/email/email')>()
  return {
    ...mod,
    sendInviteEmail: vi.fn().mockResolvedValue(undefined),
  }
})

beforeEach<CustomTestContext>(defaultBeforeEach(false))

describe('invites Service', () => {
  it<CustomTestContext>('admin can create invite', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)
    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    expect(invite.email).toBe('newuser@test.com')
    expect(invite.id).toBeDefined()

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })
    expect(dbInvite?.invitedBy).toBe(admin.id)
    expect(dbInvite?.usedAt).toBeNull()
    expect(dbInvite?.token).toBeDefined()
  })

  it<CustomTestContext>('non-admin cannot create invite', async ({ db }) => {
    await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const user = await createTestUser(db, {
      name: 'Regular User',
      email: 'user@test.com',
      password: 'pass1234',
    })

    const userCtx = buildTestContext(db, user)

    await expect(async () =>
      invitesService.create(userCtx, {
        email: 'newuser@test.com',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it<CustomTestContext>('cannot invite existing user', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    await createTestUser(db, {
      name: 'Existing User',
      email: 'existing@test.com',
      password: 'pass1234',
    })

    const adminCtx = buildTestContext(db, admin)

    await expect(async () =>
      invitesService.create(adminCtx, {
        email: 'existing@test.com',
      }),
    ).rejects.toThrow(/User with this email already exists/)
  })

  it<CustomTestContext>('cannot create duplicate pending invite', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    await expect(async () =>
      invitesService.create(adminCtx, {
        email: 'newuser@test.com',
      }),
    ).rejects.toThrow(/An active invite for this email already exists/)
  })

  it<CustomTestContext>('admin can list invites', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    await invitesService.create(adminCtx, { email: 'user1@test.com' })
    await invitesService.create(adminCtx, { email: 'user2@test.com' })

    const result = await invitesService.list(adminCtx)

    expect(result.invites).toHaveLength(2)
    expect(result.invites.find(i => i.email === 'user1@test.com')).toBeTruthy()
    expect(result.invites.find(i => i.email === 'user2@test.com')).toBeTruthy()
  })

  it<CustomTestContext>('non-admin cannot list invites', async ({ db }) => {
    await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const user = await createTestUser(db, {
      name: 'Regular User',
      email: 'user@test.com',
      password: 'pass1234',
    })

    const userCtx = buildTestContext(db, user)

    await expect(async () => invitesService.list(userCtx)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })

  it<CustomTestContext>('can get invite by token', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    const retrievedInvite = await invitesService.get(unauthedCtx(), {
      token: dbInvite!.token,
    })

    expect(retrievedInvite.email).toBe('newuser@test.com')
    expect(retrievedInvite.expired).toBe(false)
  })

  it<CustomTestContext>('cannot get invite with invalid token', async ({ unauthedCtx }) => {
    await expect(async () =>
      invitesService.get(unauthedCtx(), {
        token: 'invalid-token',
      }),
    ).rejects.toThrow(/Invite not found/)
  })

  it<CustomTestContext>('cannot get used invite (deleted)', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    await invitesService.accept(unauthedCtx(), {
      token: dbInvite!.token,
      name: 'New User',
      password: 'newpass123',
    })

    await expect(async () =>
      invitesService.get(unauthedCtx(), {
        token: dbInvite!.token,
      }),
    ).rejects.toThrow(/Invite not found/)
  })

  it<CustomTestContext>('can accept valid invite', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    const newUser = await invitesService.accept(unauthedCtx(), {
      token: dbInvite!.token,
      name: 'New User',
      password: 'newpass123',
    })

    expect(newUser.name).toBe('New User')
    expect(newUser.email).toBe('newuser@test.com')

    const deletedInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })
    expect(deletedInvite).toBeUndefined()
  })

  it<CustomTestContext>('invite accept rejects raw html in name', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'invite-sanitized@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    await expect(async () =>
      invitesService.accept(unauthedCtx(), {
        token: dbInvite!.token,
        name: '<b>Invited</b> <User>',
        password: 'newpass123',
      }),
    ).rejects.toThrow(/Name contains invalid characters/)
  })

  it<CustomTestContext>('cannot accept used invite (deleted)', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    await invitesService.accept(unauthedCtx(), {
      token: dbInvite!.token,
      name: 'New User',
      password: 'newpass123',
    })

    await expect(async () =>
      invitesService.accept(unauthedCtx(), {
        token: dbInvite!.token,
        name: 'Another User',
        password: 'anotherpass123',
      }),
    ).rejects.toThrow(/Invite not found or has been used/)
  })

  it<CustomTestContext>('admin can revoke invite', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const result = await invitesService.revoke(adminCtx, {
      inviteId: invite.id,
    })

    expect(result.success).toBe(true)

    const revokedInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })
    expect(revokedInvite).toBeUndefined()
  })

  it<CustomTestContext>('non-admin cannot revoke invite', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const user = await createTestUser(db, {
      name: 'Regular User',
      email: 'user@test.com',
      password: 'pass1234',
    })

    const adminCtx = buildTestContext(db, admin)
    const userCtx = buildTestContext(db, user)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    await expect(async () =>
      invitesService.revoke(userCtx, {
        inviteId: invite.id,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it<CustomTestContext>('admin can resend invite', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const originalDbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    await new Promise(resolve => setTimeout(resolve, 10))

    const resentInvite = await invitesService.resend(adminCtx, {
      inviteId: invite.id,
    })

    expect(resentInvite.email).toBe('newuser@test.com')
    expect(resentInvite.id).toBe(originalDbInvite!.id)

    const updatedDbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })
    expect(updatedDbInvite?.token).not.toBe(originalDbInvite?.token)
  })

  it<CustomTestContext>('cannot resend used invite (deleted)', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    await invitesService.accept(unauthedCtx(), {
      token: dbInvite!.token,
      name: 'New User',
      password: 'newpass123',
    })

    await expect(async () =>
      invitesService.resend(adminCtx, {
        inviteId: invite.id,
      }),
    ).rejects.toThrow(/Invite not found/)
  })

  it<CustomTestContext>('invite includes inviter information', async ({ db }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const result = await invitesService.list(adminCtx)
    const createdInvite = result.invites.find(i => i.id === invite.id)

    expect(createdInvite?.invitedBy.id).toBe(admin.id)
    expect(createdInvite?.invitedBy.name).toBe('Admin User')
    expect(createdInvite?.invitedBy.email).toBe('admin@test.com')
  })

  it<CustomTestContext>('all invites create user role', async ({ db, unauthedCtx }) => {
    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    const invite = await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    const dbInvite = await db.query.invites.findFirst({
      where: eq(invites.id, invite.id),
    })

    const newUser = await invitesService.accept(unauthedCtx(), {
      token: dbInvite!.token,
      name: 'New User',
      password: 'userpass123',
    })

    const user = await db.query.users.findFirst({
      where: eq(users.email, newUser.email),
    })
    expect(user?.role).toBe('user')
  })

  it<CustomTestContext>('email sending is called during invite creation', async ({ db }) => {
    vi.mocked(sendInviteEmail).mockClear()

    const admin = await createTestUser(db, {
      name: 'Admin User',
      email: 'admin@test.com',
      password: 'pass1234',
      role: 'admin',
    })

    const adminCtx = buildTestContext(db, admin)

    await invitesService.create(adminCtx, {
      email: 'newuser@test.com',
    })

    expect(sendInviteEmail).toHaveBeenCalledOnce()
    expect(vi.mocked(sendInviteEmail).mock.calls[0][1]).toBe('newuser@test.com')
  })
})
