import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createMemoryTerminal } from 'clerc'
import { afterEach, describe, expect, it } from 'vitest'
import { createCli } from '../cli.ts'

const tempDirs: string[] = []

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litekeep-cli-sync-'))
  tempDirs.push(dir)
  return dir
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function extractUrl(input: string | URL | Request): URL {
  if (typeof input === 'string') {
    return new URL(input)
  }
  if (input instanceof URL) {
    return input
  }
  return new URL(input.url)
}

function createMigrateSourceFetch(): typeof globalThis.fetch {
  const routes: Record<string, unknown> = {
    '/api/v1/users/me/stats': { numBookmarks: 1 },
    '/api/v1/lists': {
      lists: [{ id: 'src_l1', name: 'Reading', icon: '📖', type: 'manual', parentId: null, public: false }],
    },
    '/api/v1/feeds': { feeds: [] },
    '/api/v1/tags': { tags: [{ id: 'src_t1', name: 'tech', numBookmarks: 1 }], nextCursor: null },
    '/api/v1/rules': {
      rules: [
        {
          id: 'src_r1',
          name: 'AutoFav',
          description: null,
          enabled: true,
          event: { type: 'tagAdded', tagId: 'src_t1' },
          condition: { type: 'hasTag', tagId: 'src_t1' },
          actions: [{ type: 'addToList', listId: 'src_l1' }],
        },
      ],
    },
    '/api/v1/bookmarks': {
      bookmarks: [
        {
          id: 'src_bm1',
          createdAt: '2026-01-01T00:00:00.000Z',
          modifiedAt: null,
          title: 'Spec',
          archived: false,
          favourited: false,
          taggingStatus: 'success',
          summarizationStatus: null,
          note: null,
          summary: null,
          source: 'cli',
          userId: 'u1',
          tags: [{ id: 'src_t1', name: 'tech', attachedBy: 'human' }],
          content: { type: 'link', url: 'https://spec.example' },
          assets: [],
        },
      ],
      nextCursor: null,
    },
  }

  return async input => {
    const url = extractUrl(input)
    const payload = routes[url.pathname]
    return payload !== undefined ? jsonResponse(payload) : jsonResponse({}, 404)
  }
}

function createMigrateDestHandler(destActions: Array<{ path: string; body: unknown }>) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const requestObj = input instanceof Request ? input : undefined
    const url = extractUrl(input)
    const method = init?.method ?? requestObj?.method ?? 'GET'
    const rawBody = init?.body ?? (requestObj ? await requestObj.clone().text() : undefined)
    const body = typeof rawBody === 'string' && rawBody.length > 0 ? (JSON.parse(rawBody) as unknown) : undefined

    if (method === 'GET' && url.pathname === '/api/v1/lists') {
      return jsonResponse({ lists: [] })
    }
    if (method === 'GET' && url.pathname === '/api/v1/tags') {
      return jsonResponse({ tags: [{ id: 'dest_t1', name: 'tech', numBookmarks: 0 }], nextCursor: null })
    }
    if (method === 'PUT' && url.pathname === '/api/v1/lists/dest_l1/bookmarks/dest_bm1') {
      destActions.push({ path: url.pathname, body })
      return new Response(null, { status: 204 })
    }

    const postResponses: Record<string, unknown> = {
      '/api/v1/lists': { id: 'dest_l1', name: 'Reading', icon: '📖', type: 'manual', parentId: null, public: false },
      '/api/v1/tags': { id: 'dest_t1', name: 'tech' },
      '/api/v1/rules': { id: 'dest_r1' },
      '/api/v1/bookmarks': { id: 'dest_bm1' },
      '/api/v1/bookmarks/dest_bm1/tags': { attached: ['dest_t1'] },
    }
    const created = method === 'POST' ? postResponses[url.pathname] : undefined
    if (created !== undefined) {
      destActions.push({ path: url.pathname, body })
      return jsonResponse(created, 201)
    }

    return jsonResponse({}, 404)
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(async dir => fs.rm(dir, { recursive: true, force: true })))
})

describe('litekeep cli dump, migrate, and wipe', () => {
  it('dumps account data into a tar.gz archive with manifest and assets', async () => {
    const dir = await createTempDir()
    const outFile = path.join(dir, 'backup.tar.gz')
    const extractDir = path.join(dir, 'extracted')
    await fs.mkdir(extractDir, { recursive: true })

    const jsonRoutes: Record<string, unknown> = {
      '/api/v1/users/me': { id: 'u1', name: 'Ada', email: 'ada@example.com', image: null, localUser: true },
      '/api/v1/users/me/settings': {
        bookmarkClickAction: 'open_original_link',
        archiveDisplayBehaviour: 'hide',
        timezone: 'UTC',
        backupsEnabled: false,
        backupsFrequency: 'daily',
        backupsRetentionDays: 30,
        readerFontSize: null,
        readerLineHeight: null,
        readerFontFamily: null,
        autoTaggingEnabled: null,
        autoSummarizationEnabled: null,
        tagStyle: 'as-generated',
        curatedTagIds: null,
        inferredTagLang: null,
      },
      '/api/v1/lists': {
        lists: [{ id: 'l1', name: 'Saved', icon: '📚', type: 'manual', parentId: null, public: false }],
      },
      '/api/v1/tags': { tags: [{ id: 't1', name: 'news', numBookmarks: 1 }], nextCursor: null },
      '/api/v1/rules': { rules: [] },
      '/api/v1/feeds': { feeds: [] },
      '/api/v1/prompts': { prompts: [] },
      '/api/v1/webhooks': { webhooks: [] },
      '/api/v1/bookmarks': {
        bookmarks: [
          {
            id: 'bm_1',
            createdAt: '2026-01-01T00:00:00.000Z',
            modifiedAt: null,
            title: 'Example',
            archived: false,
            favourited: false,
            taggingStatus: 'success',
            summarizationStatus: null,
            note: null,
            summary: null,
            source: 'cli',
            userId: 'u1',
            tags: [],
            content: { type: 'link', url: 'https://example.com' },
            assets: [],
          },
        ],
        nextCursor: null,
      },
      '/api/v1/assets': {
        assets: [
          {
            id: 'ast_1',
            assetType: 'image',
            size: 5,
            contentType: 'image/png',
            fileName: 'img.png',
            bookmarkId: 'bm_1',
            bookmarkTitle: 'Example',
            bookmarkUrl: 'https://example.com',
          },
        ],
        nextCursor: null,
        totalCount: 1,
        totalSize: 5,
      },
    }

    const fetchMock: typeof globalThis.fetch = async input => {
      const url = extractUrl(input)
      if (url.pathname === '/api/v1/assets/ast_1') {
        return new Response('PNG!!', { status: 200 })
      }
      const payload = jsonRoutes[url.pathname]
      return payload !== undefined ? jsonResponse(payload) : jsonResponse({}, 404)
    }

    const cli = createCli({ fetch: fetchMock })
    const terminal = createMemoryTerminal({
      env: { LITEKEEP_SERVER_ADDR: 'https://keep.test', LITEKEEP_API_KEY: 'ak2_env' },
    })

    const res = await cli.run(['dump', '--output', outFile], { terminal })
    expect(res.exitCode).toBe(0)

    execFileSync('tar', ['-xzf', outFile, '-C', extractDir])
    const manifest = JSON.parse(await fs.readFile(path.join(extractDir, 'manifest.json'), 'utf-8')) as {
      counts: { bookmarks: number; assets: number; lists: number; tags: number }
    }
    expect(manifest.counts).toMatchObject({ bookmarks: 1, assets: 1, lists: 1, tags: 1 })
    expect(await fs.readFile(path.join(extractDir, 'assets', 'files', 'ast_1'), 'utf-8')).toBe('PNG!!')
  })

  it('wipes account resources in dependency order and deletes child lists before parents', async () => {
    const deleteCalls: string[] = []
    let bookmarksFetched = 0

    const routes: Record<string, () => unknown> = {
      '/api/v1/users/me/stats': () => ({ numBookmarks: 1 }),
      '/api/v1/rules': () => ({ rules: [{ id: 'r1' }] }),
      '/api/v1/feeds': () => ({ feeds: [{ id: 'f1' }] }),
      '/api/v1/webhooks': () => ({ webhooks: [{ id: 'w1' }] }),
      '/api/v1/prompts': () => ({ prompts: [{ id: 'p1' }] }),
      '/api/v1/bookmarks': () => {
        bookmarksFetched += 1
        return { bookmarks: bookmarksFetched === 1 ? [{ id: 'bm_1' }] : [], nextCursor: null }
      },
      '/api/v1/lists': () => ({
        lists: [
          { id: 'parent', name: 'P', icon: '📁', type: 'manual', parentId: null, public: false },
          { id: 'child', name: 'C', icon: '📄', type: 'manual', parentId: 'parent', public: false },
        ],
      }),
    }

    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      const url = extractUrl(input)
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET')

      if (method === 'DELETE') {
        deleteCalls.push(url.pathname)
        return url.pathname === '/api/v1/tags/unused'
          ? jsonResponse({ deletedTags: 2 })
          : new Response(null, { status: 204 })
      }
      const route = routes[url.pathname]
      return route !== undefined ? jsonResponse(route()) : jsonResponse({}, 404)
    }

    const cli = createCli({ fetch: fetchMock })
    const terminal = createMemoryTerminal({
      env: { LITEKEEP_SERVER_ADDR: 'https://keep.test', LITEKEEP_API_KEY: 'ak2_env' },
    })

    const res = await cli.run(['wipe', '-y'], { terminal })
    expect(res.exitCode).toBe(0)
    expect(deleteCalls).toEqual([
      '/api/v1/rules/r1',
      '/api/v1/feeds/f1',
      '/api/v1/webhooks/w1',
      '/api/v1/prompts/p1',
      '/api/v1/bookmarks/bm_1',
      '/api/v1/lists/child',
      '/api/v1/lists/parent',
      '/api/v1/tags/unused',
    ])
  })

  it('migrates lists, tags, rules, and bookmarks from source server to destination server', async () => {
    const destActions: Array<{ path: string; body: unknown }> = []
    const srcFetch = createMigrateSourceFetch()
    const destFetch = createMigrateDestHandler(destActions)

    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      const url = extractUrl(input)
      return url.origin === 'https://src.test' ? srcFetch(input, init) : destFetch(input, init)
    }

    const cli = createCli({ fetch: fetchMock })
    const terminal = createMemoryTerminal({
      env: { LITEKEEP_SERVER_ADDR: 'https://src.test', LITEKEEP_API_KEY: 'ak2_src' },
    })

    const res = await cli.run(
      [
        'migrate',
        '-y',
        '--dest-server',
        'https://dest.test',
        '--dest-api-key',
        'ak2_dest',
        '--exclude-user-settings',
        '--exclude-ai-prompts',
        '--exclude-webhooks',
      ],
      { terminal },
    )
    expect(res.exitCode).toBe(0)

    const rulePost = destActions.find(a => a.path === '/api/v1/rules')
    expect(rulePost?.body).toMatchObject({
      name: 'AutoFav',
      event: { type: 'tagAdded', tagId: 'dest_t1' },
      condition: { type: 'hasTag', tagId: 'dest_t1' },
      actions: [{ type: 'addToList', listId: 'dest_l1' }],
    })
    expect(destActions.some(a => a.path === '/api/v1/lists/dest_l1/bookmarks/dest_bm1')).toBe(true)
  })
})
