import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QuotaApproved, saveAsset } from '@liteuni/litekeep-core'
import { assets, backupsTable } from '@liteuni/litekeep-db/schema'
import { describe, expect, it, vi } from 'vitest'
import { createTestServer, testPngBytes } from '../support/app-harness'

await vi.hoisted(async () => {
  await import('../support/test-env')
})

describe('users, api-keys, settings resources, invites, admin, and spa static serving', () => {
  it('supports users endpoints, settings, avatar, account deletion, and api keys lifecycle', async () => {
    const { app, signUp } = await createTestServer()
    const user = await signUp({ name: 'Account User', email: 'account@example.com', password: 'password123' })
    const jsonHeaders = { 'Content-Type': 'application/json', Cookie: user.cookie }

    const meRes = await app.request('http://localhost:3000/api/v1/users/me', {
      headers: { Cookie: user.cookie },
    })
    expect(meRes.status).toBe(200)
    expect(await meRes.json()).toMatchObject({ email: 'account@example.com', role: 'admin' })

    const patchProfile = await app.request('http://localhost:3000/api/v1/users/me/profile', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Updated Name' }),
    })
    expect(patchProfile.status).toBe(204)

    const patchSettings = await app.request('http://localhost:3000/api/v1/users/me/settings', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ bookmarkClickAction: 'open_original_link' }),
    })
    expect(patchSettings.status).toBe(204)

    const getSettings = await app.request('http://localhost:3000/api/v1/users/me/settings', {
      headers: { Cookie: user.cookie },
    })
    expect(getSettings.status).toBe(200)
    expect(await getSettings.json()).toMatchObject({ bookmarkClickAction: 'open_original_link' })

    const avatarForm = new FormData()
    avatarForm.append('file', new File([testPngBytes], 'avatar.png', { type: 'image/png' }))
    const avatarRes = await app.request('http://localhost:3000/api/v1/users/me/avatar', {
      method: 'POST',
      headers: { Cookie: user.cookie },
      body: avatarForm,
    })
    expect(avatarRes.status).toBe(200)
    const { assetId } = (await avatarRes.json()) as { assetId: string }
    expect(assetId.length).toBeGreaterThan(0)

    const clearAvatar = await app.request('http://localhost:3000/api/v1/users/me/avatar', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ assetId: null }),
    })
    expect(clearAvatar.status).toBe(204)

    expect(
      (await app.request('http://localhost:3000/api/v1/users/me/stats', { headers: { Cookie: user.cookie } })).status,
    ).toBe(200)
    expect(
      (await app.request('http://localhost:3000/api/v1/users/me/bookmark-counts', { headers: { Cookie: user.cookie } }))
        .status,
    ).toBe(200)
    expect(
      (await app.request('http://localhost:3000/api/v1/users/me/storage', { headers: { Cookie: user.cookie } })).status,
    ).toBe(200)
    expect(
      (await app.request('http://localhost:3000/api/v1/users/me/has-wrapped', { headers: { Cookie: user.cookie } }))
        .status,
    ).toBe(200)
    expect(
      (await app.request('http://localhost:3000/api/v1/users/me/wrapped', { headers: { Cookie: user.cookie } })).status,
    ).toBe(200)

    const exchanged = await app.request('http://localhost:3000/api/v1/api-keys/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyName: 'CLI Key',
        email: 'account@example.com',
        password: 'password123',
        scopes: ['fullaccess'],
      }),
    })
    expect(exchanged.status).toBe(201)
    const exchangedBody = (await exchanged.json()) as { id: string; key: string; keyId: string; keyStart: string }
    expect(exchangedBody.keyStart).toBe(exchangedBody.keyId)

    const validateRes = await app.request('http://localhost:3000/api/v1/api-keys/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: exchangedBody.key }),
    })
    expect(validateRes.status).toBe(200)
    expect(await validateRes.json()).toEqual({ success: true })

    const listKeysRes = await app.request('http://localhost:3000/api/v1/api-keys', {
      headers: { Cookie: user.cookie },
    })
    expect(listKeysRes.status).toBe(200)
    const listedKeys = (await listKeysRes.json()) as { keys: { keyId: string; keyStart: string }[] }
    expect(listedKeys.keys[0]?.keyStart).toBe(listedKeys.keys[0]?.keyId)

    const regenRes = await app.request(`http://localhost:3000/api/v1/api-keys/${exchangedBody.id}/regenerate`, {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(regenRes.status).toBe(200)
    const { key: newKey } = (await regenRes.json()) as { key: string }
    expect(newKey).not.toBe(exchangedBody.key)

    const revokeRes = await app.request(`http://localhost:3000/api/v1/api-keys/${exchangedBody.id}`, {
      method: 'DELETE',
      headers: { Cookie: user.cookie },
    })
    expect(revokeRes.status).toBe(204)

    const revokedValidate = await app.request('http://localhost:3000/api/v1/api-keys/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: newKey }),
    })
    expect(revokedValidate.status).toBe(401)

    const deleteAccount = await app.request('http://localhost:3000/api/v1/users/me', {
      method: 'DELETE',
      headers: jsonHeaders,
      body: JSON.stringify({ password: 'password123' }),
    })
    expect(deleteAccount.status).toBe(204)
  })

  it('supports feeds, backups, rules, prompts, webhooks, import sessions, and problem reports', async () => {
    const { db, app, signUp } = await createTestServer()
    const user = await signUp({ name: 'Resources User', email: 'resources@example.com', password: 'password123' })
    const userId = user.body.user!.id
    const jsonHeaders = { 'Content-Type': 'application/json', Cookie: user.cookie }

    const feedRes = await app.request('http://localhost:3000/api/v1/feeds', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Tech Feed', url: 'https://example.com/feed.xml', enabled: true }),
    })
    expect(feedRes.status).toBe(201)
    const feed = (await feedRes.json()) as { id: string }

    expect(
      (
        await app.request(`http://localhost:3000/api/v1/feeds/${feed.id}/fetch`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(204)

    const backupRes = await app.request('http://localhost:3000/api/v1/backups', {
      method: 'POST',
      headers: { Cookie: user.cookie },
    })
    expect(backupRes.status).toBe(201)
    const backup = (await backupRes.json()) as { id: string }

    const unreadyDownload = await app.request(`http://localhost:3000/api/v1/backups/${backup.id}/download`, {
      headers: { Cookie: user.cookie },
    })
    expect(unreadyDownload.status).toBe(404)

    const zipBytes = Buffer.from(`PK\x05\x06${'\0'.repeat(18)}`)
    const backupAssetId = 'backup-asset-1'
    await db.insert(assets).values({
      id: backupAssetId,
      userId,
      assetType: 'backup',
      contentType: 'application/zip',
      size: zipBytes.length,
      fileName: 'backup.zip',
    })
    await saveAsset({
      userId,
      assetId: backupAssetId,
      asset: zipBytes,
      metadata: { contentType: 'application/zip', fileName: 'backup.zip' },
      quotaApproved: QuotaApproved._create(userId, zipBytes.length),
    })
    await db.insert(backupsTable).values({
      id: 'backup-ready',
      userId,
      size: zipBytes.length,
      bookmarkCount: 1,
      status: 'success',
      assetId: backupAssetId,
    })

    const readyDownload = await app.request('http://localhost:3000/api/v1/backups/backup-ready/download', {
      headers: { Cookie: user.cookie },
    })
    expect(readyDownload.status).toBe(200)
    expect(readyDownload.headers.get('Content-type')).toBe('application/zip')

    const ruleRes = await app.request('http://localhost:3000/api/v1/rules', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Fav rule',
        description: null,
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'favouriteBookmark' }],
      }),
    })
    expect(ruleRes.status).toBe(201)
    const rule = (await ruleRes.json()) as { id: string }
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/rules/${rule.id}`, {
          method: 'PATCH',
          headers: jsonHeaders,
          body: JSON.stringify({
            name: 'Fav rule updated',
            description: 'Updated',
            enabled: false,
            event: { type: 'bookmarkAdded' },
            condition: { type: 'alwaysTrue' },
            actions: [{ type: 'favouriteBookmark' }],
          }),
        })
      ).status,
    ).toBe(200)

    const promptRes = await app.request('http://localhost:3000/api/v1/prompts', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ text: 'Use short tags', appliesTo: 'all_tagging' }),
    })
    expect(promptRes.status).toBe(201)
    const listPrompts = await app.request('http://localhost:3000/api/v1/prompts', {
      headers: { Cookie: user.cookie },
    })
    expect(listPrompts.status).toBe(200)
    expect(((await listPrompts.json()) as { prompts: unknown[] }).prompts).toHaveLength(1)

    const webhookRes = await app.request('http://localhost:3000/api/v1/webhooks', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ url: 'https://hooks.example.com/events', events: ['created'] }),
    })
    expect(webhookRes.status).toBe(201)

    const sessionRes = await app.request('http://localhost:3000/api/v1/import-sessions', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Pocket Export' }),
    })
    expect(sessionRes.status).toBe(201)
    const { id: sessionId } = (await sessionRes.json()) as { id: string }

    const stageRes = await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/bookmarks`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        bookmarks: [
          {
            type: 'link',
            url: 'https://example.com/imported',
            title: 'Imported Link',
            sourceAddedAt: '2026-01-15T10:00:00.000Z',
          },
        ],
      }),
    })
    expect(stageRes.status).toBe(204)

    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/results`, {
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/pause`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/finalize`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/pause`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}/resume`, {
          method: 'POST',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await app.request(`http://localhost:3000/api/v1/import-sessions/${sessionId}`, {
          method: 'DELETE',
          headers: { Cookie: user.cookie },
        })
      ).status,
    ).toBe(200)

    const reportRes = await app.request('http://localhost:3000/api/v1/problem-reports', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ category: 'bug', description: 'Something failed during smoke test' }),
    })
    expect(reportRes.status).toBe(412)
  })

  it('supports admin operations, invites, observability routes, and spa fallback', async () => {
    const spaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'litekeep-spa-test-'))
    fs.mkdirSync(path.join(spaDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(spaDir, 'index.html'), '<!doctype html><html><body>LiteKeep SPA</body></html>')
    fs.writeFileSync(path.join(spaDir, 'assets', 'app.js'), 'console.log("litekeep")')

    try {
      const { app, signUp } = await createTestServer({ webDistDir: spaDir, disableStatic: false })
      const admin = await signUp({ name: 'Admin User', email: 'admin2@example.com', password: 'password123' })
      const member = await signUp({ name: 'Normal User', email: 'member2@example.com', password: 'password123' })

      const adminJson = { 'Content-Type': 'application/json', Cookie: admin.cookie }

      expect((await app.request('http://localhost:3000/api/health')).status).toBe(200)
      expect((await app.request('http://localhost:3000/api/version')).status).toBe(200)
      expect((await app.request('http://localhost:3000/api/v1/config')).status).toBe(200)

      const memberBlocked = await app.request('http://localhost:3000/api/v1/admin/stats', {
        headers: { Cookie: member.cookie },
      })
      expect(memberBlocked.status).toBe(403)

      const statsRes = await app.request('http://localhost:3000/api/v1/admin/stats', {
        headers: { Cookie: admin.cookie },
      })
      expect(statsRes.status).toBe(200)
      expect(await statsRes.json()).toEqual({ numUsers: 2, numBookmarks: 0 })

      expect(
        (await app.request('http://localhost:3000/api/v1/admin/users/stats', { headers: { Cookie: admin.cookie } }))
          .status,
      ).toBe(200)

      const byEmailRes = await app.request('http://localhost:3000/api/v1/admin/users?email=member2@example.com', {
        headers: { Cookie: admin.cookie },
      })
      expect(byEmailRes.status).toBe(200)
      expect(await byEmailRes.json()).toMatchObject({ email: 'member2@example.com', role: 'user' })

      const updateQuota = await app.request(`http://localhost:3000/api/v1/admin/users/${member.body.user!.id}`, {
        method: 'PATCH',
        headers: adminJson,
        body: JSON.stringify({ bookmarkQuota: 100 }),
      })
      expect(updateQuota.status).toBe(200)

      const resetRes = await app.request(
        `http://localhost:3000/api/v1/admin/users/${member.body.user!.id}/reset-password`,
        {
          method: 'POST',
          headers: adminJson,
          body: JSON.stringify({ newPassword: 'resetpass123', newPasswordConfirm: 'resetpass123' }),
        },
      )
      expect(resetRes.status).toBe(200)

      const purgeRes = await app.request(
        `http://localhost:3000/api/v1/admin/users/${member.body.user!.id}/purge-over-quota`,
        {
          method: 'POST',
          headers: adminJson,
          body: JSON.stringify({ dryRun: true }),
        },
      )
      expect(purgeRes.status).toBe(200)
      expect(await purgeRes.json()).toMatchObject({ bookmarkQuota: 100, enqueued: false })

      expect(
        (await app.request('http://localhost:3000/api/v1/admin/jobs/stats', { headers: { Cookie: admin.cookie } }))
          .status,
      ).toBe(200)
      expect(
        (
          await app.request('http://localhost:3000/api/v1/admin/jobs/trigger/recrawl', {
            method: 'POST',
            headers: { Cookie: admin.cookie },
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await app.request('http://localhost:3000/api/v1/admin/jobs/trigger/inference', {
            method: 'POST',
            headers: adminJson,
            body: JSON.stringify({ type: 'tag', status: 'pending' }),
          })
        ).status,
      ).toBe(200)

      const createInvite = await app.request('http://localhost:3000/api/v1/invites', {
        method: 'POST',
        headers: adminJson,
        body: JSON.stringify({ email: 'invited@example.com' }),
      })
      expect(createInvite.status).toBe(201)

      const listInvites = await app.request('http://localhost:3000/api/v1/invites', {
        headers: { Cookie: admin.cookie },
      })
      const invitesBody = (await listInvites.json()) as { invites: { token: string }[] }
      const inviteToken = invitesBody.invites[0].token

      const acceptInvite = await app.request(`http://localhost:3000/api/v1/invites/${inviteToken}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Invited User', password: 'invitepass123' }),
      })
      expect(acceptInvite.status).toBe(201)

      const invitedSignIn = await app.request('http://localhost:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          Host: 'localhost:3000',
        },
        body: JSON.stringify({ email: 'invited@example.com', password: 'invitepass123' }),
      })
      expect(invitedSignIn.status).toBe(200)

      const spaAsset = await app.request('http://localhost:3000/assets/app.js')
      expect(spaAsset.status).toBe(200)
      expect(await spaAsset.text()).toContain('console.log("litekeep")')

      const spaFallback = await app.request('http://localhost:3000/dashboard/bookmarks/123')
      expect(spaFallback.status).toBe(200)
      expect(await spaFallback.text()).toContain('LiteKeep SPA')

      const unknownApi = await app.request('http://localhost:3000/api/v1/unknown-endpoint')
      expect(unknownApi.status).toBe(404)
      expect(await unknownApi.json()).toMatchObject({ code: 'NOT_FOUND' })
    } finally {
      fs.rmSync(spaDir, { recursive: true, force: true })
    }
  })

  it('records HTTP metrics and protects /api/metrics with configured bearer token', async () => {
    vi.resetModules()
    vi.doMock('@liteuni/litekeep-shared/config', () => ({
      default: {
        prometheus: { enabled: true, metricsToken: 'metrics-secret-token' },
      },
    }))

    try {
      const { Hono } = await import('hono')
      const { metricsRoute, registerMetrics } = await import('../../src/routes/metrics')
      const app = new Hono()
        .use('/api/*', registerMetrics)
        .get('/api/ping/:id', c => c.json({ id: c.req.param('id') }))
        .route('/api/metrics', metricsRoute)

      const ping = await app.request('http://localhost:3000/api/ping/123')
      expect(ping.status).toBe(200)

      const unauthorized = await app.request('http://localhost:3000/api/metrics')
      expect(unauthorized.status).toBe(401)

      const authorized = await app.request('http://localhost:3000/api/metrics', {
        headers: { Authorization: 'Bearer metrics-secret-token' },
      })
      expect(authorized.status).toBe(200)
      expect(authorized.headers.get('content-type')).toContain('text/plain')

      const metricsText = await authorized.text()
      expect(metricsText).toContain(
        'litekeep_http_requests_total{method="GET",route="/api/ping/:id",status="200",ok="true"} 1',
      )
      expect(metricsText).toContain(
        'litekeep_http_request_duration_seconds_count{method="GET",route="/api/ping/:id",status="200",ok="true"} 1',
      )
      expect(metricsText).toContain('litekeep_process_start_time_seconds')
    } finally {
      vi.doUnmock('@liteuni/litekeep-shared/config')
      vi.resetModules()
    }
  })
})
