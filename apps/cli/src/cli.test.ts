import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createMemoryTerminal } from 'clerc'
import { afterEach, describe, expect, it } from 'vitest'
import { createCli } from './cli.ts'

interface RecordedRequest {
  method: string
  url: string
  headers: Headers
  jsonBody?: unknown
  isFormData: boolean
}

function makeFakeFetch(handler: (req: RecordedRequest) => Response | Promise<Response>): {
  fetch: typeof globalThis.fetch
  requests: RecordedRequest[]
} {
  const requests: RecordedRequest[] = []
  const fetchFn: typeof globalThis.fetch = async (input, init) => {
    const requestObj = input instanceof Request ? input : undefined
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = init?.method ?? requestObj?.method ?? 'GET'
    const headers = new Headers(init?.headers ?? requestObj?.headers)
    const rawBody = init?.body ?? (requestObj ? await requestObj.clone().text() : undefined)

    let jsonBody: unknown
    let isFormData = false
    if (rawBody instanceof FormData) {
      isFormData = true
    } else if (typeof rawBody === 'string' && rawBody.length > 0) {
      try {
        jsonBody = JSON.parse(rawBody) as unknown
      } catch {
        jsonBody = rawBody
      }
    }

    const recorded: RecordedRequest = { method, url, headers, jsonBody, isFormData }
    requests.push(recorded)
    return handler(recorded)
  }
  return { fetch: fetchFn, requests }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const tempDirs: string[] = []

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litekeep-cli-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(async dir => fs.rm(dir, { recursive: true, force: true })))
})

describe('litekeep cli commands', () => {
  it('prints error and exit code 1 when api key is missing', async () => {
    const dir = await createTempDir()
    const cli = createCli({ configPath: path.join(dir, 'missing.json') })
    const terminal = createMemoryTerminal({ env: {} })

    const res = await cli.run(['whoami'], { terminal })
    expect(res.exitCode).toBe(1)
    expect(terminal.stderrText()).toContain('Missing required option: --api-key')
  })

  it('writes auth config and reads it back on subsequent commands', async () => {
    const dir = await createTempDir()
    const configPath = path.join(dir, 'config.json')
    const { fetch, requests } = makeFakeFetch(() =>
      jsonResponse({ id: 'usr_1', name: 'Ada', email: 'ada@example.com', image: null, localUser: true }),
    )
    const cli = createCli({ configPath, fetch })

    const initTerminal = createMemoryTerminal({ env: {} })
    const initRes = await cli.run(
      ['auth', 'init', '--force', '--server-addr', 'https://keep.test/', '--api-key', 'ak2_saved', '--json'],
      { terminal: initTerminal },
    )
    expect(initRes.exitCode).toBe(0)
    expect(JSON.parse(initTerminal.stdoutText())).toEqual({
      configPath,
      serverAddr: 'https://keep.test',
    })

    const whoamiTerminal = createMemoryTerminal({ env: {} })
    const whoamiRes = await cli.run(['whoami', '--json'], { terminal: whoamiTerminal })
    expect(whoamiRes.exitCode).toBe(0)
    expect(JSON.parse(whoamiTerminal.stdoutText())).toMatchObject({ id: 'usr_1', email: 'ada@example.com' })
    expect(requests[0].headers.get('authorization')).toBe('Bearer ak2_saved')
  })

  it('handles bookmarks add --stdin, list --all, update --no-archive, and search', async () => {
    const { fetch, requests } = makeFakeFetch(req => {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/api/v1/bookmarks') {
        return jsonResponse(
          {
            id: 'bm_1',
            createdAt: '2026-01-01T00:00:00.000Z',
            modifiedAt: null,
            title: 'Stdin Note',
            archived: false,
            favourited: false,
            taggingStatus: 'pending',
            summarizationStatus: null,
            note: null,
            summary: null,
            source: 'cli',
            userId: 'usr_1',
            tags: [{ id: 't1', name: 'work', attachedBy: 'human' }],
            content: { type: 'text', text: 'hello from stdin', sourceUrl: null },
            assets: [],
          },
          201,
        )
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/bookmarks/bm_1/tags') {
        return jsonResponse({ attached: ['t1'] })
      }
      if (req.method === 'PUT' && url.pathname === '/api/v1/lists/lst_1/bookmarks/bm_1') {
        return new Response(null, { status: 204 })
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/bookmarks') {
        const cursor = url.searchParams.get('cursor')
        if (cursor === null) {
          return jsonResponse({
            bookmarks: [
              {
                id: 'bm_1',
                createdAt: '2026-01-01T00:00:00.000Z',
                modifiedAt: null,
                title: 'First',
                archived: true,
                favourited: false,
                taggingStatus: 'success',
                summarizationStatus: null,
                note: null,
                summary: null,
                source: 'cli',
                userId: 'usr_1',
                tags: [{ id: 't1', name: 'dev', attachedBy: 'human' }],
                content: { type: 'link', url: 'https://example.com' },
                assets: [],
              },
            ],
            nextCursor: 'page2',
          })
        }
        return jsonResponse({ bookmarks: [], nextCursor: null })
      }
      if (req.method === 'PATCH' && url.pathname === '/api/v1/bookmarks/bm_1') {
        return jsonResponse({ id: 'bm_1', archived: false, favourited: true })
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/bookmarks/search') {
        return jsonResponse({ bookmarks: [], nextCursor: null })
      }
      return jsonResponse({ message: 'Not handled' }, 404)
    })

    const cli = createCli({ fetch })
    const env = { LITEKEEP_SERVER_ADDR: 'https://keep.test', LITEKEEP_API_KEY: 'ak2_env' }

    const addTerm = createMemoryTerminal({ env, stdin: 'hello from stdin' })
    const addRes = await cli.run(
      ['bookmarks', 'add', '--stdin', '--title', 'Stdin Note', '--tag-name', 'work', '--list-id', 'lst_1', '--json'],
      { terminal: addTerm },
    )
    expect(addRes.exitCode).toBe(0)
    expect(JSON.parse(addTerm.stdoutText())).toMatchObject([{ id: 'bm_1', tags: ['work'] }])

    const listTerm = createMemoryTerminal({ env })
    const listRes = await cli.run(['bookmarks', 'list', '--include-archived', '--all', '--json'], {
      terminal: listTerm,
    })
    expect(listRes.exitCode).toBe(0)
    expect(JSON.parse(listTerm.stdoutText())).toMatchObject({ bookmarks: [{ id: 'bm_1', tags: ['dev'] }] })
    const listReqUrl = new URL(requests.find(r => r.url.includes('/api/v1/bookmarks?'))!.url)
    expect(listReqUrl.searchParams.has('archived')).toBe(false)

    const updTerm = createMemoryTerminal({ env })
    const updRes = await cli.run(['bookmarks', 'update', '--no-archive', '--favourite', 'bm_1', '--json'], {
      terminal: updTerm,
    })
    expect(updRes.exitCode).toBe(0)
    const patchReq = requests.find(r => r.method === 'PATCH' && r.url.endsWith('/api/v1/bookmarks/bm_1'))!
    expect(patchReq.jsonBody).toEqual({ archived: false, favourited: true })

    const searchTerm = createMemoryTerminal({ env })
    const searchRes = await cli.run(
      ['bookmarks', 'search', 'typescript', '--sort-order', 'desc', '--search-mode', 'hybrid', '--json'],
      { terminal: searchTerm },
    )
    expect(searchRes.exitCode).toBe(0)
    const searchUrl = new URL(requests.find(r => r.url.includes('/bookmarks/search'))!.url)
    expect(searchUrl.searchParams.get('q')).toBe('typescript')
    expect(searchUrl.searchParams.get('sortOrder')).toBe('desc')
    expect(searchUrl.searchParams.get('searchMode')).toBe('hybrid')
  })

  it('uploads SingleFile archives and downloads assets to disk', async () => {
    const dir = await createTempDir()
    const htmlPath = path.join(dir, 'saved.html')
    const outAssetPath = path.join(dir, 'downloaded.bin')
    await fs.writeFile(htmlPath, '<html><body>archived</body></html>')

    const { fetch, requests } = makeFakeFetch(req => {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/api/v1/bookmarks/singlefile') {
        return jsonResponse({ id: 'bm_sf' }, 201)
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/assets/ast_9') {
        return new Response('asset-bytes', { status: 200, headers: { 'content-type': 'image/png' } })
      }
      return jsonResponse({}, 404)
    })

    const cli = createCli({ fetch })
    const env = { LITEKEEP_SERVER_ADDR: 'https://keep.test', LITEKEEP_API_KEY: 'ak2_env' }

    const sfTerm = createMemoryTerminal({ env })
    const sfRes = await cli.run(
      ['bookmarks', 'import-singlefile', htmlPath, '--url', 'https://example.org', '--if-exists', 'append', '--json'],
      { terminal: sfTerm },
    )
    expect(sfRes.exitCode).toBe(0)
    expect(JSON.parse(sfTerm.stdoutText())).toEqual({ id: 'bm_sf' })
    expect(requests[0].url).toContain('ifexists=append')
    expect(requests[0].isFormData).toBe(true)

    const dlTerm = createMemoryTerminal({ env })
    const dlRes = await cli.run(['assets', 'download', 'ast_9', '-o', outAssetPath, '--json'], { terminal: dlTerm })
    expect(dlRes.exitCode).toBe(0)
    expect(await fs.readFile(outAssetPath, 'utf-8')).toBe('asset-bytes')
    expect(JSON.parse(dlTerm.stdoutText())).toMatchObject({
      assetId: 'ast_9',
      output: outAssetPath,
      contentType: 'image/png',
      size: 11,
    })
  })

  it('supports lists, tags, highlights, and admin subcommands', async () => {
    const { fetch, requests } = makeFakeFetch(req => {
      const url = new URL(req.url)
      if (req.method === 'GET' && url.pathname === '/api/v1/lists') {
        return jsonResponse({
          lists: [
            {
              id: 'l1',
              name: 'Root',
              icon: '📁',
              type: 'manual',
              description: null,
              query: null,
              parentId: null,
              public: false,
            },
            {
              id: 'l2',
              name: 'Child',
              icon: '📄',
              type: 'manual',
              description: 'Sub',
              query: null,
              parentId: 'l1',
              public: false,
            },
          ],
        })
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/lists/stats') {
        return jsonResponse({ stats: { l1: 3, l2: 1 } })
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/tags/merge') {
        return jsonResponse({ mergedIntoTagId: 't1', deletedTags: ['t2', 't3'] })
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/bookmarks/bm_7/highlights') {
        return jsonResponse({
          highlights: [
            {
              id: 'h1',
              bookmarkId: 'bm_7',
              startOffset: 0,
              endOffset: 4,
              color: 'yellow',
              text: 'quote',
              note: null,
              userId: 'u1',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        })
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/admin/jobs/trigger/inference') {
        return jsonResponse({ success: true })
      }
      return jsonResponse({}, 404)
    })

    const cli = createCli({ fetch })
    const env = { LITEKEEP_SERVER_ADDR: 'https://keep.test', LITEKEEP_API_KEY: 'ak2_env' }

    const listsTerm = createMemoryTerminal({ env })
    expect((await cli.run(['lists', 'list'], { terminal: listsTerm })).exitCode).toBe(0)
    expect(listsTerm.stdoutText()).toContain('📁 Root / 📄 Child')

    const mergeTerm = createMemoryTerminal({ env })
    expect(
      (
        await cli.run(['tags', 'merge', '--into', 't1', '--from', 't2', '--from', 't3', '--json'], {
          terminal: mergeTerm,
        })
      ).exitCode,
    ).toBe(0)
    expect(requests.find(r => r.url.endsWith('/tags/merge'))?.jsonBody).toEqual({
      intoTagId: 't1',
      fromTagIds: ['t2', 't3'],
    })

    const hlTerm = createMemoryTerminal({ env })
    expect((await cli.run(['highlights', 'list', '--bookmark', 'bm_7', '--json'], { terminal: hlTerm })).exitCode).toBe(
      0,
    )
    expect(JSON.parse(hlTerm.stdoutText())).toMatchObject([{ id: 'h1', text: 'quote' }])

    const jobTerm = createMemoryTerminal({ env })
    expect(
      (
        await cli.run(['admin', 'jobs', 'retag-all', '--status', 'failure', '--modified-within', '1h', '--json'], {
          terminal: jobTerm,
        })
      ).exitCode,
    ).toBe(0)
    expect(requests.find(r => r.url.endsWith('/admin/jobs/trigger/inference'))?.jsonBody).toEqual({
      type: 'tag',
      status: 'failure',
      modifiedWithinSeconds: 3600,
    })
  })
})
