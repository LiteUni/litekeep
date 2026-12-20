import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import { Buffer } from 'node:buffer'
import { execFileSync, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleepMs } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { BookmarkTypes } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { normalizeTextLength } from '@liteuni/litekeep-shared/utils/reading-progress-dom'

type ApiClient = ReturnType<typeof getApiClient>
type ApiBookmark = LitekeepApiSchemas['Bookmark']
type ApiList = LitekeepApiSchemas['List']
interface ApiTag {
  id: string
  name: string
}
type LinkContent = Extract<ApiBookmark['content'], { type: 'link' }>
type CrawlStatus = NonNullable<LinkContent['crawlStatus']>

const PASSWORD = 'test1234'
const RELEASE_IMAGE_REPO = 'ghcr.io/liteuni/litekeep'
const LOCAL_IMAGE = 'litekeep-seed-snapshot:local'

const USER_DATASETS = {
  test1: {
    tagNames: ['research', 'docs', 'product', 'unused'],
    urls: [
      'https://www.nasa.gov/',
      'https://www.nationalgeographic.com/',
      'https://www.theverge.com/',
      'https://www.wired.com/',
      'https://www.apple.com/ipad-pro/',
      'https://www.figma.com/',
      'https://linear.app/',
      'https://www.notion.com/',
      'https://stripe.com/',
      'https://www.shopify.com/',
      'https://developer.mozilla.org/en-US/docs/Web',
      'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
      'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      'https://developer.mozilla.org/en-US/docs/Web/CSS',
      'https://web.dev/learn/html',
      'https://web.dev/learn/css',
      'https://web.dev/learn/javascript',
      'https://www.raspberrypi.com/products/raspberry-pi-5/',
      'https://www.postgresql.org/docs/current/index.html',
      'https://docs.docker.com/get-started/',
    ],
    texts: [
      {
        title: 'Seed snapshot note 1',
        text: 'LiteKeep keeps everything in one place. The quick brown fox jumps over the lazy dog, and the highlights in this note should survive every upgrade.',
        note: 'A text bookmark with highlights',
        highlights: [
          { text: 'quick brown fox', color: 'yellow' as const, note: null },
          {
            text: 'survive every upgrade',
            color: 'green' as const,
            note: 'The whole point of this snapshot',
          },
          { text: 'LiteKeep', color: 'blue' as const, note: null },
        ],
      },
      {
        title: 'Seed snapshot note 2',
        text: '# Markdown note\n\n- first item\n- second item\n\nSome **bold** text and a [link](https://github.com/LiteUni/litekeep).',
        note: null,
        highlights: [],
      },
    ],
    assets: [
      {
        kind: 'image' as const,
        fileName: 'seed-pixel.png',
        title: 'Seed snapshot image',
      },
      {
        kind: 'pdf' as const,
        fileName: 'seed-document.pdf',
        title: 'Seed snapshot PDF',
      },
    ],
    lists: {
      root: 'Reading Queue',
      child: 'Reference',
      smartTag: 'Research Smart',
      smartFav: 'Favorites Smart',
    },
  },
  test2: {
    tagNames: ['engineering', 'design', 'ops'],
    urls: [
      'https://github.com/features/actions',
      'https://www.cloudflare.com/',
      'https://web.dev/',
      'https://www.raspberrypi.com/products/raspberry-pi-5/',
    ],
    texts: [
      {
        title: 'Seed snapshot note 3',
        text: 'Notes from the engineering sync: ship the migration tests before the next release.',
        note: 'Owned by test2',
        highlights: [],
      },
    ],
    assets: [],
    lists: {
      root: 'Workbench',
      child: 'Deep Dives',
      smartTag: 'Engineering Smart',
      smartFav: 'Archived Smart',
    },
  },
} as const

type UserDataset = (typeof USER_DATASETS)[keyof typeof USER_DATASETS]

const USERS = [
  {
    email: 'test1@example.com',
    name: 'Seed Test 1',
    datasetKey: 'test1',
  },
  {
    email: 'test2@example.com',
    name: 'Seed Test 2',
    datasetKey: 'test2',
  },
  { email: 'test3@example.com', name: 'Seed Test 3', datasetKey: null },
] as const

const PIXEL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

interface SeededBookmark {
  id: string
  type: 'link' | 'text' | 'asset'
  url: string | null
  title: string
  crawlStatus: CrawlStatus | null
  note: string | null
}

interface SeededUserManifest {
  email: string
  password: string
  seeded: boolean
  apiKeyName: string
  counts: {
    bookmarks: number
    tags: number
    manualLists: number
    smartLists: number
    highlights: number
    rules: number
    prompts: number
    feeds: number
    webhooks: number
    importSessions: number
  }
  bookmarks: SeededBookmark[]
  tags: string[]
  lists: {
    name: string
    type: 'manual' | 'smart'
    parentName: string | null
    query: string | null
  }[]
  highlights: { bookmarkTitle: string; text: string; color: string }[]
  readingProgress: { bookmarkTitle: string; percent: number }[]
}

interface SharingManifest {
  ownerEmail: string
  listName: string
  collaborators: {
    email: string
    role: 'viewer' | 'editor'
    status: 'accepted' | 'pending'
  }[]
  bookmarksAddedByCollaborators: { email: string; title: string }[]
}

interface SnapshotManifest {
  createdAt: string
  litekeepVersion: string
  image: string
  sourceCommit: string | null
  generatorCommit: string | null
  archive: string
  users: SeededUserManifest[]
  sharing: SharingManifest[]
}

interface Options {
  release: string | null
  replace: boolean
}

function out(line: string): void {
  process.stdout.write(`${line}\n`)
}

function logStep(title: string): void {
  out(`\n== ${title}`)
}

function logInfo(message: string): void {
  out(`  -- ${message}`)
}

function logSuccess(message: string): void {
  out(`  OK ${message}`)
}

function logWarn(message: string): void {
  out(`  !! ${message}`)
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

function parseReleaseFlag(arg: string, nextArg: string | undefined): string {
  const value = arg === '--release' ? (nextArg ?? '') : arg.slice('--release='.length)
  if (value === '' || value.startsWith('--')) {
    throw new Error('--release expects a version like 0.36.0')
  }
  return value
}

function parseOptions(argv: string[]): Options {
  let release = process.env.SEED_SNAPSHOT_RELEASE ?? null
  let replace = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--release' || arg.startsWith('--release=')) {
      release = parseReleaseFlag(arg, arg === '--release' ? argv[++i] : undefined)
    } else if (arg === '--replace') {
      replace = true
    } else if (arg !== '--') {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  if (release !== null) {
    release = release.replace(/^v/, '')
    if (!/^\d+\.\d+\.\d+$/.test(release)) {
      throw new Error(`--release expects a version like 0.36.0, got "${release}"`)
    }
  }
  return { release, replace }
}

async function waitUntil(
  fn: () => Promise<boolean>,
  description: string,
  timeoutMs = 60000,
  intervalMs = 1000,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      if (await fn()) return
    } catch {
      // Services may still be warming up
    }
    await sleepMs(intervalMs)
  }
  throw new Error(`${description} timed out after ${timeoutMs}ms`)
}

async function getRandomPort(): Promise<number> {
  const server = net.createServer()
  return new Promise<number>((resolve, reject) => {
    server.unref()
    server.on('error', reject)
    server.listen(0, () => {
      const address = server.address() as net.AddressInfo
      server.close(() => resolve(address.port))
    })
  })
}

function getBaseUrl(): string {
  const port = process.env.LITEKEEP_PORT
  if (port === undefined || port === '') {
    throw new Error('LITEKEEP_PORT is not set; start the containers first')
  }
  return `http://localhost:${port}`
}

function getApiClient(apiKey?: string) {
  return createLitekeepClient({
    baseUrl: `${getBaseUrl()}/api/v1`,
    headers: {
      ...(apiKey !== undefined && apiKey !== '' ? { authorization: `Bearer ${apiKey}` } : {}),
    },
  })
}

async function waitForHealthy(port: number): Promise<void> {
  await waitUntil(
    async () => {
      const res = await fetch(`http://localhost:${port}/api/health`)
      return res.status === 200
    },
    'LiteKeep stack to become healthy',
    Number(process.env.SEED_SNAPSHOT_HEALTH_TIMEOUT_MS ?? 120_000),
    1_000,
  )
}

async function captureDockerLogs(composeDir: string, composeEnv: NodeJS.ProcessEnv): Promise<void> {
  const logsDir = path.join(composeDir, 'docker-logs')
  await fs.mkdir(logsDir, { recursive: true })

  for (const service of ['web', 'meilisearch', 'chrome']) {
    try {
      execSync(`/bin/sh -c 'docker compose logs ${service} > "${logsDir}/${service}.log" 2>&1'`, {
        cwd: composeDir,
        env: composeEnv,
        stdio: 'ignore',
      })
      logInfo(`Captured logs for ${service}`)
    } catch (error) {
      logWarn(`Failed to capture logs for ${service}: ${String(error)}`)
    }
  }
}

async function startContainers(composeDir: string, dataDir: string, image: string, options: Options) {
  const port = await getRandomPort()
  const skipBuild = process.env.SEED_SNAPSHOT_NO_BUILD === '1' || process.env.SEED_SNAPSHOT_SKIP_BUILD === '1'
  const composeEnv: NodeJS.ProcessEnv = {
    ...process.env,
    LITEKEEP_PORT: String(port),
    SEED_SNAPSHOT_DATA_DIR: dataDir,
    SEED_SNAPSHOT_IMAGE: image,
  }

  let upArgs: string
  if (options.release !== null) {
    logStep(`Pulling ${image}`)
    execFileSync('docker', ['pull', image], { stdio: 'inherit' })
    upArgs = '--no-build'
  } else {
    upArgs = skipBuild ? '' : '--build'
  }

  logStep(`Starting docker compose on port ${port}`)
  execSync(`docker compose up ${upArgs} -d`, {
    cwd: composeDir,
    stdio: 'inherit',
    env: composeEnv,
  })

  process.env.LITEKEEP_PORT = String(port)

  try {
    logInfo('Waiting for LiteKeep to report healthy...')
    await waitForHealthy(port)
    await sleepMs(5_000)
    logSuccess('Containers are ready')
  } catch (error) {
    logWarn('LiteKeep did not become healthy; stopping docker compose')
    await captureDockerLogs(composeDir, composeEnv)
    execSync('docker compose down', {
      cwd: composeDir,
      env: composeEnv,
      stdio: 'inherit',
    })
    throw error
  }

  let stopped = false
  return {
    port,
    async stop(): Promise<void> {
      if (stopped) return
      stopped = true
      logStep('Collecting docker logs')
      await captureDockerLogs(composeDir, composeEnv)
      logStep('Stopping docker compose')
      execSync('docker compose down', {
        cwd: composeDir,
        env: composeEnv,
        stdio: 'inherit',
      })
    },
  }
}

async function signUpUserBetterAuth(input: { name: string; email: string; password: string }) {
  const baseUrl = getBaseUrl()
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Better Auth CSRF check requires Origin on Node fetch requests
      Origin: baseUrl,
    },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(`Failed to sign up ${input.email}: ${response.status} ${await response.text()}`)
  }
}

async function createUser(
  authlessClient: ApiClient,
  email: string,
  name: string,
): Promise<{ client: ApiClient; apiKey: string }> {
  logInfo(`Creating ${email}`)
  await signUpUserBetterAuth({ name, email, password: PASSWORD })

  const keyName = `seed-snapshot-${email}`
  const { key } = expectData(
    await authlessClient.POST('/api-keys/exchange', {
      body: { email, password: PASSWORD, keyName },
    }),
    `exchangeApiKey(${email})`,
  )

  return { client: getApiClient(key), apiKey: key }
}

async function uploadAsset(
  apiKey: string,
  file: { bytes: Uint8Array; fileName: string; contentType: string },
): Promise<string> {
  const form = new FormData()
  form.append(
    'file',
    new File([new Uint8Array(file.bytes)], file.fileName, {
      type: file.contentType,
    }),
  )
  const response = await fetch(`${getBaseUrl()}/api/v1/assets`, {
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

async function createLists(
  client: ApiClient,
  dataset: UserDataset,
): Promise<{ manualLists: ApiList[]; smartLists: ApiList[] }> {
  const root = expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.root,
        description: 'Seed snapshot root manual list',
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
        description: 'Seed snapshot nested manual list',
        icon: '📁',
        type: 'manual',
        parentId: root.id,
      },
    }),
    'createList(child)',
  )
  const smartTag = expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.smartTag,
        description: 'Seed snapshot smart list by tag',
        icon: '🏷️',
        type: 'smart',
        query: `tag:${dataset.tagNames[0]}`,
      },
    }),
    'createList(smartTag)',
  )
  const smartFav = expectData(
    await client.POST('/lists', {
      body: {
        name: dataset.lists.smartFav,
        description: 'Seed snapshot smart list by state',
        icon: '😍',
        type: 'smart',
        query: dataset.lists.smartFav.includes('Archived') ? 'is:archived' : 'is:fav',
        parentId: root.id,
      },
    }),
    'createList(smartFav)',
  )

  return {
    manualLists: [root, child],
    smartLists: [smartTag, smartFav],
  }
}

async function createLinkBookmarks(
  client: ApiClient,
  dataset: UserDataset,
  tags: ApiTag[],
  lists: ApiList[],
): Promise<SeededBookmark[]> {
  // Leave the "unused" tag unattached on purpose
  const attachableTags = tags.filter(tag => tag.name !== 'unused')
  const bookmarks: SeededBookmark[] = []
  for (const [index, url] of dataset.urls.entries()) {
    const bookmark = expectData(
      await client.POST('/bookmarks', {
        body: {
          type: BookmarkTypes.LINK,
          url,
          title: `Seed snapshot bookmark ${index + 1}`,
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
        body: {
          tags: attachedTags.map(tag => ({
            tagId: tag.id,
            tagName: tag.name,
          })),
        },
      }),
      'attachTagsToBookmark',
    )

    expectOk(
      await client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: {
          path: { listId: lists[index % lists.length].id, bookmarkId: bookmark.id },
        },
      }),
      'addBookmarkToList',
    )

    let note: string | null = null
    if (index % 3 === 0) {
      note = `Seed note for bookmark ${index + 1}`
      expectData(
        await client.PATCH('/bookmarks/{bookmarkId}', {
          params: { path: { bookmarkId: bookmark.id } },
          body: { note },
        }),
        'updateBookmark(note)',
      )
    }

    bookmarks.push({
      id: bookmark.id,
      type: 'link',
      url,
      title: bookmark.title ?? `Seed snapshot bookmark ${index + 1}`,
      crawlStatus: null,
      note,
    })
  }
  return bookmarks
}

async function createTextBookmarks(client: ApiClient, dataset: UserDataset, tags: ApiTag[]): Promise<SeededBookmark[]> {
  const bookmarks: SeededBookmark[] = []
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
    bookmarks.push({
      id: bookmark.id,
      type: 'text',
      url: null,
      title: entry.title,
      crawlStatus: null,
      note: entry.note,
    })
  }
  return bookmarks
}

async function createAssetBookmarks(
  client: ApiClient,
  apiKey: string,
  dataset: UserDataset,
  repoRoot: string,
): Promise<SeededBookmark[]> {
  const bookmarks: SeededBookmark[] = []
  for (const [index, entry] of dataset.assets.entries()) {
    const bytes =
      entry.kind === 'image'
        ? Buffer.from(PIXEL_PNG_BASE64, 'base64')
        : await fs.readFile(path.join(repoRoot, 'packages/e2e_tests/fixtures/test.pdf'))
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
    bookmarks.push({
      id: bookmark.id,
      type: 'asset',
      url: null,
      title: entry.title,
      crawlStatus: null,
      note: null,
    })
  }
  return bookmarks
}

async function createHighlights(
  client: ApiClient,
  dataset: UserDataset,
  textBookmarks: SeededBookmark[],
): Promise<SeededUserManifest['highlights']> {
  const highlights: SeededUserManifest['highlights'] = []
  for (const [index, entry] of dataset.texts.entries()) {
    const bookmark = textBookmarks[index]
    for (const spec of entry.highlights) {
      const startOffset = entry.text.indexOf(spec.text)
      if (startOffset < 0) {
        throw new Error(`Highlight text "${spec.text}" not found in "${entry.title}"`)
      }
      expectData(
        await client.POST('/highlights', {
          body: {
            bookmarkId: bookmark.id,
            startOffset,
            endOffset: startOffset + spec.text.length,
            color: spec.color,
            text: spec.text,
            note: spec.note,
          },
        }),
        'createHighlight',
      )
      highlights.push({
        bookmarkTitle: bookmark.title,
        text: spec.text,
        color: spec.color,
      })
    }
  }
  return highlights
}

function getTerminalCrawlStatus(bookmark: ApiBookmark): CrawlStatus | null {
  if (bookmark.content.type !== BookmarkTypes.LINK) {
    return null
  }
  const status = bookmark.content.crawlStatus ?? null
  return status === 'success' || status === 'failure' ? status : null
}

async function waitForCrawls(client: ApiClient, bookmarks: SeededBookmark[]): Promise<void> {
  const pending = new Set(bookmarks.filter(b => b.type === 'link').map(bookmark => bookmark.id))
  await waitUntil(
    async () => {
      for (const bookmark of bookmarks) {
        if (!pending.has(bookmark.id)) continue

        const latest = expectData(
          await client.GET('/bookmarks/{bookmarkId}', {
            params: { path: { bookmarkId: bookmark.id } },
          }),
          `getBookmark(${bookmark.id})`,
        )
        const terminalStatus = getTerminalCrawlStatus(latest)
        if (terminalStatus !== null) {
          bookmark.crawlStatus = terminalStatus
          pending.delete(bookmark.id)
          logInfo(`${bookmark.url ?? bookmark.id} crawled with status ${terminalStatus}`)
        }
      }
      return pending.size === 0
    },
    'Seed bookmark crawls to reach terminal status',
    Number(process.env.SEED_SNAPSHOT_CRAWL_TIMEOUT_MS ?? 180_000),
    3_000,
  )
}

async function recordReadingProgress(
  client: ApiClient,
  bookmarks: SeededBookmark[],
): Promise<SeededUserManifest['readingProgress']> {
  const crawled = bookmarks.filter(b => b.type === 'link' && b.crawlStatus === 'success').slice(0, 2)
  const progress: SeededUserManifest['readingProgress'] = []
  for (const [index, bookmark] of crawled.entries()) {
    const percent = index === 0 ? 35 : 80
    const latest = expectData(
      await client.GET('/bookmarks/{bookmarkId}', {
        params: {
          path: { bookmarkId: bookmark.id },
          query: { includeContent: true },
        },
      }),
      `getBookmarkContent(${bookmark.id})`,
    )
    const html = latest.content.type === BookmarkTypes.LINK ? (latest.content.htmlContent ?? '') : ''
    const textLength = normalizeTextLength(html.replace(/<[^>]*>/g, ' '))
    expectOk(
      await client.PUT('/bookmarks/{bookmarkId}/reading-progress', {
        params: { path: { bookmarkId: bookmark.id } },
        body: {
          readingProgressOffset: Math.floor((textLength * percent) / 100),
          readingProgressPercent: percent,
        },
      }),
      'updateBookmarkReadingProgress',
    )
    progress.push({ bookmarkTitle: bookmark.title, percent })
  }
  return progress
}

function emptyManifest(email: string): SeededUserManifest {
  return {
    email,
    password: PASSWORD,
    seeded: false,
    apiKeyName: `seed-snapshot-${email}`,
    counts: {
      bookmarks: 0,
      tags: 0,
      manualLists: 0,
      smartLists: 0,
      highlights: 0,
      rules: 0,
      prompts: 0,
      feeds: 0,
      webhooks: 0,
      importSessions: 0,
    },
    bookmarks: [],
    tags: [],
    lists: [],
    highlights: [],
    readingProgress: [],
  }
}

interface SeededUserState {
  manifest: SeededUserManifest
  client: ApiClient
  tags: ApiTag[]
  manualLists: ApiList[]
}

async function seedUser(
  client: ApiClient,
  apiKey: string,
  user: (typeof USERS)[number],
  dataset: UserDataset,
  repoRoot: string,
): Promise<SeededUserState> {
  logStep(`Seeding ${user.email}`)
  const tags = await seedTags(client, dataset.tagNames)
  const { manualLists, smartLists } = await createLists(client, dataset)
  const links = await createLinkBookmarks(client, dataset, tags, manualLists)
  const texts = await createTextBookmarks(client, dataset, tags)
  const assets = await createAssetBookmarks(client, apiKey, dataset, repoRoot)
  const highlights = await createHighlights(client, dataset, texts)
  const bookmarks = [...links, ...texts, ...assets]
  await waitForCrawls(client, bookmarks)
  const readingProgress = await recordReadingProgress(client, bookmarks)

  const manifest = emptyManifest(user.email)
  manifest.seeded = true
  manifest.bookmarks = bookmarks
  manifest.tags = tags.map(tag => tag.name)
  manifest.lists = [...manualLists, ...smartLists].map(list => ({
    name: list.name,
    type: list.type,
    parentName: list.parentId === manualLists[0]?.id ? manualLists[0].name : null,
    query: list.query ?? null,
  }))
  manifest.highlights = highlights
  manifest.readingProgress = readingProgress
  manifest.counts.bookmarks = bookmarks.length
  manifest.counts.tags = tags.length
  manifest.counts.manualLists = manualLists.length
  manifest.counts.smartLists = smartLists.length
  manifest.counts.highlights = highlights.length

  return { manifest, client, tags, manualLists }
}

async function seedSharing(
  owner: SeededUserState,
  editor: SeededUserState,
  pendingViewer: { email: string },
): Promise<SharingManifest> {
  logStep('Seeding a shared list')
  const list = owner.manualLists[0]
  expectData(
    await owner.client.POST('/lists/{listId}/collaborators', {
      params: { path: { listId: list.id } },
      body: { email: editor.manifest.email, role: 'editor' },
    }),
    'addListCollaborator(editor)',
  )
  const { invitations } = expectData(await editor.client.GET('/lists/invitations'), 'listListInvitations')
  const invitation = invitations.find(inv => inv.listId === list.id)
  if (!invitation) {
    throw new Error(`No pending invitation for ${editor.manifest.email}`)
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
      body: { email: pendingViewer.email, role: 'viewer' },
    }),
    'addListCollaborator(viewer)',
  )

  const editorBookmark = editor.manifest.bookmarks.find(b => b.type === 'link')
  if (!editorBookmark) {
    throw new Error(`${editor.manifest.email} has no link bookmarks`)
  }
  expectOk(
    await editor.client.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
      params: { path: { listId: list.id, bookmarkId: editorBookmark.id } },
    }),
    'addEditorBookmarkToSharedList',
  )
  logSuccess(`Shared "${list.name}"`)

  return {
    ownerEmail: owner.manifest.email,
    listName: list.name,
    collaborators: [
      { email: editor.manifest.email, role: 'editor', status: 'accepted' },
      { email: pendingViewer.email, role: 'viewer', status: 'pending' },
    ],
    bookmarksAddedByCollaborators: [{ email: editor.manifest.email, title: editorBookmark.title }],
  }
}

async function seedSettingsAndAutomation(state: SeededUserState) {
  logStep(`Seeding settings, rules, prompts and feeds for ${state.manifest.email}`)
  const { client, tags, manualLists, manifest } = state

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
        description: 'Seed snapshot rule',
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
  manifest.counts.rules = 2

  expectData(
    await client.POST('/prompts', {
      body: {
        text: 'Prefer short, lowercase tags.',
        appliesTo: 'all_tagging',
      },
    }),
    'createPrompt(1)',
  )
  expectData(
    await client.POST('/prompts', {
      body: {
        text: 'Keep summaries under three sentences.',
        appliesTo: 'summary',
      },
    }),
    'createPrompt(2)',
  )
  manifest.counts.prompts = 2

  // Disabled so the feed worker doesn't import a moving set of bookmarks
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
  manifest.counts.feeds = 1
}

async function seedImportSession(state: SeededUserState) {
  logStep(`Seeding an import session for ${state.manifest.email}`)
  const { client, manifest } = state
  const { id } = expectData(
    await client.POST('/import-sessions', {
      body: {
        name: 'Seed snapshot import',
        rootListId: state.manualLists[0].id,
      },
    }),
    'createImportSession',
  )
  const imported = [
    {
      type: 'text' as const,
      title: 'Seed snapshot imported note 1',
      content: 'Imported from another read-it-later app.',
      tags: ['imported'],
      listIds: [],
    },
    {
      type: 'text' as const,
      title: 'Seed snapshot imported note 2',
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
  await waitUntil(
    async () => {
      const stats = expectData(
        await client.GET('/import-sessions/{id}', {
          params: { path: { id } },
        }),
        'getImportSession',
      )
      return stats.status === 'completed' || stats.status === 'failed'
    },
    'Import session to finish',
    Number(process.env.SEED_SNAPSHOT_IMPORT_TIMEOUT_MS ?? 120_000),
    2_000,
  )
  const stats = expectData(
    await client.GET('/import-sessions/{id}', {
      params: { path: { id } },
    }),
    'getImportSession(final)',
  )
  if (stats.status !== 'completed' || stats.failedBookmarks > 0 || stats.completedBookmarks !== imported.length) {
    throw new Error(
      `Import session ${stats.status}: ${stats.completedBookmarks}/${imported.length} completed, ${stats.failedBookmarks} failed`,
    )
  }
  logSuccess(`Import session completed: ${imported.length} bookmarks`)

  const { items } = expectData(
    await client.GET('/import-sessions/{id}/results', {
      params: { path: { id }, query: { limit: imported.length } },
    }),
    'getImportSessionResults',
  )
  for (const item of items) {
    if (item.resultBookmarkId === null || item.resultBookmarkId === '') {
      throw new Error(`Imported "${item.title ?? ''}" has no resulting bookmark`)
    }
    const entry = imported.find(e => e.title === item.title)
    manifest.bookmarks.push({
      id: item.resultBookmarkId,
      type: 'text',
      url: null,
      title: item.title ?? '',
      crawlStatus: null,
      note: entry && 'note' in entry ? (entry.note ?? null) : null,
    })
  }
  for (const tag of imported.flatMap(e => e.tags)) {
    if (!manifest.tags.includes(tag)) manifest.tags.push(tag)
  }
  manifest.counts.importSessions = 1
  manifest.counts.bookmarks = manifest.bookmarks.length
  manifest.counts.tags = manifest.tags.length
}

// Created last so none of the seeding above fires it
async function seedWebhook(state: SeededUserState) {
  expectData(
    await state.client.POST('/webhooks', {
      body: {
        url: 'https://example.com/litekeep-seed-webhook',
        events: ['created', 'crawled'],
        token: 'seed-snapshot-token',
      },
    }),
    'createWebhook',
  )
  state.manifest.counts.webhooks = 1
}

async function createUsersAndSeedData(repoRoot: string): Promise<{
  users: SeededUserManifest[]
  sharing: SharingManifest[]
}> {
  const authlessClient = getApiClient()

  logStep('Creating seed users')
  const clients = new Map<string, { client: ApiClient; apiKey: string }>()
  for (const user of USERS) {
    clients.set(user.email, await createUser(authlessClient, user.email, user.name))
  }

  const seeded = new Map<string, SeededUserState>()
  const manifests: SeededUserManifest[] = []
  for (const user of USERS) {
    const { client, apiKey } = clients.get(user.email)!
    if (user.datasetKey === null) {
      const manifest = emptyManifest(user.email)
      manifests.push(manifest)
      logSuccess(`${user.email} left empty`)
      continue
    }
    const state = await seedUser(client, apiKey, user, USER_DATASETS[user.datasetKey], repoRoot)
    seeded.set(user.email, state)
    manifests.push(state.manifest)
  }

  const test1 = seeded.get('test1@example.com')!
  const test2 = seeded.get('test2@example.com')!
  const sharing = [await seedSharing(test1, test2, { email: 'test3@example.com' })]
  await seedSettingsAndAutomation(test1)
  await seedImportSession(test2)
  await seedWebhook(test1)

  // Let background queues drain before archiving the data dir
  await sleepMs(Number(process.env.SEED_SNAPSHOT_SETTLE_MS ?? 15_000))

  return { users: manifests, sharing }
}

function formatSnapshotTimestamp(date: Date): string {
  const pad = (num: number) => String(num).padStart(2, '0')
  return [
    date.getUTCFullYear(),
    '-',
    pad(date.getUTCMonth() + 1),
    '-',
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('')
}

function gitRevParse(repoRoot: string, rev: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', rev], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

async function writeSnapshot(params: {
  dataDir: string
  repoRoot: string
  image: string
  options: Options
  users: SeededUserManifest[]
  sharing: SharingManifest[]
}): Promise<void> {
  const snapshotsDir = path.join(params.repoRoot, 'snapshots')
  await fs.mkdir(snapshotsDir, { recursive: true })

  const createdAt = new Date()
  const release = params.options.release
  const baseName = release !== null ? `seed-data-v${release}` : `seed-data-${formatSnapshotTimestamp(createdAt)}`
  const archiveName = `${baseName}.tar.gz`
  const manifestName = `${baseName}.json`
  const archivePath = path.join(snapshotsDir, archiveName)
  const manifestPath = path.join(snapshotsDir, manifestName)

  logStep('Archiving data directory')
  execFileSync('tar', ['--exclude', '._*', '-czf', archivePath, '-C', params.dataDir, '.'], {
    cwd: params.repoRoot,
    env: {
      ...process.env,
      COPYFILE_DISABLE: '1',
    },
    stdio: 'inherit',
  })

  const headCommit = gitRevParse(params.repoRoot, 'HEAD')
  const manifest: SnapshotManifest = {
    createdAt: createdAt.toISOString(),
    litekeepVersion: release ?? 'dev',
    image: params.image,
    sourceCommit: release !== null ? gitRevParse(params.repoRoot, `v${release}^{commit}`) : headCommit,
    generatorCommit: headCommit,
    archive: archiveName,
    users: params.users,
    sharing: params.sharing,
  }
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

  logSuccess(`Wrote ${archivePath}`)
  logSuccess(`Wrote ${manifestPath}`)
}

// On Linux the container writes as root; fall back to removing via container if needed
async function removeDataDir(dataDir: string): Promise<void> {
  try {
    await fs.rm(dataDir, { force: true, recursive: true })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EACCES' && code !== 'EPERM') throw error
    logInfo('Removing the previous data dir through docker')
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '-v',
        `${path.dirname(dataDir)}:/work`,
        'alpine:3',
        'rm',
        '-rf',
        `/work/${path.basename(dataDir)}`,
      ],
      { stdio: 'inherit' },
    )
  }
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2))
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const packageRoot = path.join(__dirname, '..')
  const repoRoot = path.join(packageRoot, '..', '..')
  const composeDir = packageRoot
  const dataDir = path.join(packageRoot, '.tmp', 'data')
  const image = options.release !== null ? `${RELEASE_IMAGE_REPO}:${options.release}` : LOCAL_IMAGE

  if (options.release !== null && !options.replace) {
    const existing = ['.tar.gz', '.json']
      .map(ext => path.join(repoRoot, 'snapshots', `seed-data-v${options.release}${ext}`))
      .filter(file => existsSync(file))
    if (existing.length > 0) {
      throw new Error(
        `${existing.map(f => path.relative(repoRoot, f)).join(' and ')} already exist; pass --replace to regenerate them`,
      )
    }
  }

  await removeDataDir(dataDir)
  await fs.mkdir(dataDir, { recursive: true })
  await fs.chmod(dataDir, 0o777)

  const running = await startContainers(composeDir, dataDir, image, options)

  const stopContainers = async () => {
    await running.stop()
  }

  const handleSignal = async (signal: NodeJS.Signals) => {
    logWarn(`Received ${signal}, shutting down...`)
    await stopContainers()
    process.exit(1)
  }

  process.on('SIGINT', () => {
    void handleSignal('SIGINT')
  })
  process.on('SIGTERM', () => {
    void handleSignal('SIGTERM')
  })

  try {
    const { users, sharing } = await createUsersAndSeedData(repoRoot)
    await stopContainers()
    await writeSnapshot({ dataDir, repoRoot, image, options, users, sharing })
    logSuccess('Seed snapshot complete')
  } catch (error) {
    logWarn('Seed snapshot failed')
    console.error(error)
    await stopContainers()
    process.exitCode = 1
  }
}

void main()
