import type { UserDataset } from './datasets'
import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import process from 'node:process'
import { setTimeout as sleepMs } from 'node:timers/promises'
import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { buildSeedPdfBytes, buildSeedPngBytes } from './assets'
import { seedPassword, seedUsers, userDatasets } from './datasets'

type ApiClient = ReturnType<typeof createApiClient>
type ApiList = LitekeepApiSchemas['List']
interface ApiTag {
  id: string
  name: string
}

interface SeededBookmark {
  id: string
  type: 'link' | 'text' | 'asset'
  title: string
}

interface SeededUserState {
  email: string
  client: ApiClient
  tags: ApiTag[]
  manualLists: ApiList[]
  bookmarks: SeededBookmark[]
}

const defaultBaseUrl = 'http://127.0.0.1:8787'
const baseUrl = (process.env.LITEKEEP_URL ?? defaultBaseUrl).replace(/\/+$/, '')

function createApiClient(apiKey?: string) {
  return createLitekeepClient({
    baseUrl: `${baseUrl}/api/v1`,
    headers: {
      ...(apiKey !== undefined && apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {}),
    },
  })
}

function log(message: string): void {
  process.stdout.write(`${message}\n`)
}

function expectOk(res: { error?: unknown; response: Response }, action: string): void {
  if (res.error !== undefined || !res.response.ok) {
    throw new Error(`${action} failed (${res.response.status}): ${JSON.stringify(res.error)}`)
  }
}

function expectData<T>(res: { data?: T; error?: unknown; response: Response }, action: string): T {
  expectOk(res, action)
  if (res.data === undefined) {
    throw new Error(`${action} returned empty body (${res.response.status})`)
  }
  return res.data
}

async function waitForHealth(): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.ok) return
    } catch {
      // Server may still be starting up
    }
    await sleepMs(500)
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`)
}

async function signUpUser(email: string, name: string): Promise<void> {
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Better Auth CSRF check requires Origin on Node fetch requests
      Origin: baseUrl,
    },
    body: JSON.stringify({ name, email, password: seedPassword }),
  })
  if (!response.ok) {
    throw new Error(`Failed to sign up ${email}: ${response.status} ${await response.text()}`)
  }
}

async function createUserAndClient(
  authlessClient: ApiClient,
  email: string,
  name: string,
): Promise<{ client: ApiClient; apiKey: string }> {
  await signUpUser(email, name)
  const { key } = expectData(
    await authlessClient.POST('/api-keys/exchange', {
      body: { email, password: seedPassword, keyName: `seed-${email}` },
    }),
    `exchangeApiKey(${email})`,
  )
  return { client: createApiClient(key), apiKey: key }
}

async function uploadAsset(
  apiKey: string,
  file: { bytes: Uint8Array<ArrayBuffer>; fileName: string; contentType: string },
): Promise<string> {
  const form = new FormData()
  form.append('file', new File([file.bytes], file.fileName, { type: file.contentType }))
  const response = await fetch(`${baseUrl}/api/v1/assets`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
  })
  if (!response.ok) {
    throw new Error(`Failed to upload ${file.fileName}: ${response.status} ${await response.text()}`)
  }
  const { assetId } = (await response.json()) as { assetId: string }
  return assetId
}

async function seedTags(client: ApiClient, tagNames: readonly string[]): Promise<ApiTag[]> {
  const tags: ApiTag[] = []
  for (const name of tagNames) {
    tags.push(expectData(await client.POST('/tags', { body: { name } }), `createTag(${name})`))
  }
  return tags
}

async function seedLists(client: ApiClient, dataset: UserDataset): Promise<ApiList[]> {
  const root = expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.root,
        description: 'Seed root manual list',
        icon: '📚',
        type: 'manual',
      },
    }),
    'createList(root)',
  )
  const child = expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.child,
        description: 'Seed nested manual list',
        icon: '📁',
        type: 'manual',
        parentId: root.id,
      },
    }),
    'createList(child)',
  )
  expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.smartTag,
        description: 'Seed smart list by tag',
        icon: '🏷️',
        type: 'smart',
        query: `tag:${dataset.tagNames[0]}`,
      },
    }),
    'createList(smartTag)',
  )
  expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.smartState.name,
        description: 'Seed smart list by state',
        icon: '⭐',
        type: 'smart',
        query: dataset.lists.smartState.query,
        parentId: root.id,
      },
    }),
    'createList(smartState)',
  )
  return [root, child]
}

async function seedLinks(
  client: ApiClient,
  dataset: UserDataset,
  tags: ApiTag[],
  lists: ApiList[],
): Promise<SeededBookmark[]> {
  // Keep "unused" unattached so empty-tag UI states stay testable
  const attachableTags = tags.filter(tag => tag.name !== 'unused')
  const seeded: SeededBookmark[] = []

  for (const [index, url] of dataset.urls.entries()) {
    const title = `Seed bookmark ${index + 1}`
    const bookmark = expectData(
      await client.POST('/bookmarks', {
        body: {
          type: BookmarkTypes.LINK,
          url,
          title,
          source: 'api',
          summary: `Seeded bookmark for ${url}`,
          favourited: index % 2 === 0,
          archived: index === dataset.urls.length - 1,
          createdAt: new Date(Date.UTC(2025, 0, index + 1, 12, 0, 0)).toISOString(),
        },
      }),
      `createLinkBookmark(${url})`,
    )

    const attachedTags = [
      attachableTags[index % attachableTags.length],
      attachableTags[(index + 1) % attachableTags.length],
    ]
    expectOk(
      await client.POST('/bookmarks/{bookmarkId}/tags', {
        params: { path: { bookmarkId: bookmark.id } },
        body: { tags: attachedTags.map(tag => ({ tagId: tag.id, tagName: tag.name })) },
      }),
      'attachTagsToBookmark',
    )

    expectOk(
      await client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId: lists[index % lists.length].id, bookmarkId: bookmark.id } },
      }),
      'addBookmarkToList',
    )

    if (index % 3 === 0) {
      expectData(
        await client.PATCH('/bookmarks/{bookmarkId}', {
          params: { path: { bookmarkId: bookmark.id } },
          body: { note: `Seed note for bookmark ${index + 1}` },
        }),
        'updateBookmark(note)',
      )
    }

    seeded.push({ id: bookmark.id, type: 'link', title: bookmark.title ?? title })
  }

  return seeded
}

async function seedTextsAndHighlights(
  client: ApiClient,
  dataset: UserDataset,
  tags: ApiTag[],
): Promise<SeededBookmark[]> {
  const seeded: SeededBookmark[] = []

  for (const [index, entry] of dataset.texts.entries()) {
    const bookmark = expectData(
      await client.POST('/bookmarks', {
        body: {
          type: BookmarkTypes.TEXT,
          text: entry.text,
          title: entry.title,
          source: 'web',
          ...(entry.note !== null ? { note: entry.note } : {}),
          createdAt: new Date(Date.UTC(2025, 1, index + 1, 12, 0, 0)).toISOString(),
        },
      }),
      `createTextBookmark(${entry.title})`,
    )

    expectOk(
      await client.POST('/bookmarks/{bookmarkId}/tags', {
        params: { path: { bookmarkId: bookmark.id } },
        body: { tags: [{ tagId: tags[0].id, tagName: tags[0].name }] },
      }),
      'attachTagToTextBookmark',
    )

    for (const highlight of entry.highlights) {
      const startOffset = entry.text.indexOf(highlight.text)
      if (startOffset < 0) {
        throw new Error(`Highlight text "${highlight.text}" not found in "${entry.title}"`)
      }
      expectData(
        await client.POST('/highlights', {
          body: {
            bookmarkId: bookmark.id,
            startOffset,
            endOffset: startOffset + highlight.text.length,
            color: highlight.color,
            text: highlight.text,
            note: highlight.note,
          },
        }),
        'createHighlight',
      )
    }

    seeded.push({ id: bookmark.id, type: 'text', title: entry.title })
  }

  return seeded
}

async function seedAssets(client: ApiClient, apiKey: string, dataset: UserDataset): Promise<SeededBookmark[]> {
  const seeded: SeededBookmark[] = []

  for (const [index, entry] of dataset.assets.entries()) {
    const bytes =
      entry.kind === 'image' ? buildSeedPngBytes() : buildSeedPdfBytes('LiteKeep seed PDF document for local testing.')
    const assetId = await uploadAsset(apiKey, {
      bytes,
      fileName: entry.fileName,
      contentType: entry.kind === 'image' ? 'image/png' : 'application/pdf',
    })
    const bookmark = expectData(
      await client.POST('/bookmarks', {
        body: {
          type: BookmarkTypes.ASSET,
          assetType: entry.kind,
          assetId,
          fileName: entry.fileName,
          title: entry.title,
          source: 'web',
          createdAt: new Date(Date.UTC(2025, 2, index + 1, 12, 0, 0)).toISOString(),
        },
      }),
      `createAssetBookmark(${entry.title})`,
    )
    seeded.push({ id: bookmark.id, type: 'asset', title: entry.title })
  }

  return seeded
}

async function seedUser(
  email: string,
  client: ApiClient,
  apiKey: string,
  dataset: UserDataset,
): Promise<SeededUserState> {
  const tags = await seedTags(client, dataset.tagNames)
  const manualLists = await seedLists(client, dataset)
  const links = await seedLinks(client, dataset, tags, manualLists)
  const texts = await seedTextsAndHighlights(client, dataset, tags)
  const assets = await seedAssets(client, apiKey, dataset)
  const bookmarks = [...links, ...texts, ...assets]
  log(`  OK ${email}: ${bookmarks.length} bookmarks, ${tags.length} tags, 4 lists`)
  return { email, client, tags, manualLists, bookmarks }
}

async function seedSharing(owner: SeededUserState, editor: SeededUserState, pendingViewerEmail: string): Promise<void> {
  const list = owner.manualLists[0]
  expectData(
    await owner.client.POST('/lists/{listId}/collaborators', {
      params: { path: { listId: list.id } },
      body: { email: editor.email, role: 'editor' },
    }),
    'addListCollaborator(editor)',
  )

  const { invitations } = expectData(await editor.client.GET('/lists/invitations'), 'listListInvitations')
  const invitation = invitations.find(inv => inv.listId === list.id)
  if (!invitation) {
    throw new Error(`No pending invitation for ${editor.email}`)
  }
  expectOk(
    await editor.client.POST('/lists/invitations/{invitationId}/accept', {
      params: { path: { invitationId: invitation.id } },
    }),
    'acceptListInvitation',
  )

  expectData(
    await owner.client.POST('/lists/{listId}/collaborators', {
      params: { path: { listId: list.id } },
      body: { email: pendingViewerEmail, role: 'viewer' },
    }),
    'addListCollaborator(viewer)',
  )

  const editorLink = editor.bookmarks.find(b => b.type === 'link')
  if (!editorLink) {
    throw new Error(`${editor.email} has no link bookmarks`)
  }
  expectOk(
    await editor.client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
      params: { path: { listId: list.id, bookmarkId: editorLink.id } },
    }),
    'addEditorBookmarkToSharedList',
  )
  log(`  OK Shared "${list.name}" with ${editor.email} (editor) and ${pendingViewerEmail} (pending viewer)`)
}

async function seedSettingsAndAutomation(state: SeededUserState): Promise<void> {
  const { client, tags, manualLists } = state

  expectOk(
    await client.PATCH('/users/me/settings', {
      body: {
        bookmarkClickAction: 'expand_bookmark_preview',
        archiveDisplayBehaviour: 'hide',
        timezone: 'Europe/London',
        backupsEnabled: true,
        backupsFrequency: 'weekly',
        backupsRetentionDays: 14,
        readerFontSize: 18,
        readerLineHeight: 1.6,
        readerFontFamily: 'serif',
      },
    }),
    'updateCurrentUserSettings',
  )

  expectData(
    await client.POST('/rules', {
      body: {
        name: 'Tag GitHub links',
        description: 'Seed rule',
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'urlContains', str: 'github.com' },
        actions: [
          { type: 'addTag', tagId: tags[0].id },
          { type: 'addToList', listId: manualLists[1].id },
        ],
      },
    }),
    'createRule(1)',
  )

  expectData(
    await client.POST('/rules', {
      body: {
        name: 'Favourite tagged docs',
        description: null,
        enabled: false,
        event: { type: 'tagAdded', tagId: tags[1].id },
        condition: {
          type: 'and',
          conditions: [
            { type: 'bookmarkTypeIs', bookmarkType: 'link' },
            { type: 'titleContains', str: 'Seed' },
          ],
        },
        actions: [{ type: 'favouriteBookmark' }],
      },
    }),
    'createRule(2)',
  )

  expectData(
    await client.POST('/prompts', {
      body: { text: 'Prefer short, lowercase tags.', appliesTo: 'all_tagging' },
    }),
    'createPrompt(1)',
  )
  expectData(
    await client.POST('/prompts', {
      body: { text: 'Keep summaries under three sentences.', appliesTo: 'summary' },
    }),
    'createPrompt(2)',
  )

  // Disabled so the feed cron does not pull changing external items into seeded state
  expectData(
    await client.POST('/feeds', {
      body: {
        name: 'LiteKeep releases',
        url: 'https://github.com/LiteUni/litekeep/releases.atom',
        enabled: false,
        importTags: false,
      },
    }),
    'createFeed',
  )
}

async function seedImportSession(state: SeededUserState): Promise<void> {
  const { client, manualLists } = state
  const { id } = expectData(
    await client.POST('/import-sessions', {
      body: { name: 'Seed import', rootListId: manualLists[0].id },
    }),
    'createImportSession',
  )
  const imported = [
    {
      type: 'text' as const,
      title: 'Seed imported note 1',
      content: 'Imported from another read-it-later app.',
      tags: ['imported'],
      listIds: [],
    },
    {
      type: 'text' as const,
      title: 'Seed imported note 2',
      content: 'Another imported note, archived on import.',
      note: 'Imported with a note',
      tags: ['imported', 'archive'],
      listIds: [],
      archived: true,
    },
  ]
  expectOk(
    await client.POST('/import-sessions/{id}/bookmarks', {
      params: { path: { id } },
      body: { bookmarks: imported },
    }),
    'stageImportSessionBookmarks',
  )
  expectOk(
    await client.POST('/import-sessions/{id}/finalize', {
      params: { path: { id } },
    }),
    'finalizeImportSession',
  )

  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const stats = expectData(
      await client.GET('/import-sessions/{id}', { params: { path: { id } } }),
      'getImportSession',
    )
    if (stats.status === 'failed' || stats.failedBookmarks > 0) {
      throw new Error(
        `Import session ${stats.status}: ${stats.completedBookmarks}/${imported.length} completed, ${stats.failedBookmarks} failed`,
      )
    }
    if (stats.status === 'completed') {
      log(`  OK Import session completed (${stats.completedBookmarks} bookmarks)`)
      return
    }
    await sleepMs(500)
  }
  log('  -- Import session queued (still processing)')
}

// Created last so earlier seed mutations do not trigger webhook delivery
async function seedWebhook(state: SeededUserState): Promise<void> {
  expectData(
    await state.client.POST('/webhooks', {
      body: {
        url: 'https://example.com/litekeep-seed-webhook',
        events: ['created', 'crawled'],
        token: 'seed-webhook-token',
      },
    }),
    'createWebhook',
  )
}

async function main(): Promise<void> {
  log(`Seeding LiteKeep at ${baseUrl}`)
  await waitForHealth()

  const authlessClient = createApiClient()
  const accounts = new Map<string, { client: ApiClient; apiKey: string }>()
  for (const user of seedUsers) {
    accounts.set(user.email, await createUserAndClient(authlessClient, user.email, user.name))
    log(`  OK Created ${user.email}`)
  }

  const seededStates = new Map<string, SeededUserState>()
  for (const user of seedUsers) {
    if (user.datasetKey === null) {
      log(`  OK ${user.email}: left empty`)
      continue
    }
    const { client, apiKey } = accounts.get(user.email)!
    seededStates.set(user.email, await seedUser(user.email, client, apiKey, userDatasets[user.datasetKey]))
  }

  const test1 = seededStates.get('test1@example.com')!
  const test2 = seededStates.get('test2@example.com')!
  await seedSharing(test1, test2, 'test3@example.com')
  await seedSettingsAndAutomation(test1)
  await seedImportSession(test2)
  await seedWebhook(test1)

  log('Seed complete (password for all accounts: test1234)')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
