export const seedPassword = 'test1234'

interface SeedTextEntry {
  title: string
  text: string
  note: string | null
  highlights: {
    text: string
    color: 'yellow' | 'red' | 'green' | 'blue'
    note: string | null
  }[]
}

interface SeedAssetEntry {
  kind: 'image' | 'pdf'
  fileName: string
  title: string
}

export interface UserDataset {
  tagNames: readonly string[]
  urls: readonly string[]
  texts: readonly SeedTextEntry[]
  assets: readonly SeedAssetEntry[]
  lists: {
    root: string
    child: string
    smartTag: string
    smartState: { name: string; query: string }
  }
}

export const userDatasets = {
  test1: {
    tagNames: ['research', 'docs', 'product', 'unused'],
    urls: [
      'https://developers.cloudflare.com/workers/',
      'https://developers.cloudflare.com/d1/',
      'https://developers.cloudflare.com/r2/',
      'https://developers.cloudflare.com/queues/',
      'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
      'https://web.dev/learn/html',
      'https://github.com/LiteUni/litekeep',
      'https://www.apple.com/ipad-pro/',
      'https://stripe.com/',
      'https://linear.app/',
    ],
    texts: [
      {
        title: 'Seed note 1',
        text: 'LiteKeep keeps everything in one place. The quick brown fox jumps over the lazy dog, and highlights in this note survive every migration.',
        note: 'A text bookmark with highlights',
        highlights: [
          { text: 'quick brown fox', color: 'yellow', note: null },
          { text: 'survive every migration', color: 'green', note: 'Highlighted during local seeding' },
          { text: 'LiteKeep', color: 'blue', note: null },
        ],
      },
      {
        title: 'Seed note 2',
        text: '# Markdown note\n\n- first item\n- second item\n\nSome **bold** text and a [link](https://github.com/LiteUni/litekeep).',
        note: null,
        highlights: [],
      },
    ],
    assets: [
      {
        kind: 'image',
        fileName: 'seed-pixel.png',
        title: 'Seed image',
      },
      {
        kind: 'pdf',
        fileName: 'seed-document.pdf',
        title: 'Seed PDF',
      },
    ],
    lists: {
      root: 'Reading Queue',
      child: 'Reference',
      smartTag: 'Research Smart',
      smartState: { name: 'Favorites Smart', query: 'is:fav' },
    },
  },
  test2: {
    tagNames: ['engineering', 'design', 'ops'],
    urls: [
      'https://github.com/features/actions',
      'https://www.cloudflare.com/',
      'https://web.dev/',
      'https://developer.mozilla.org/en-US/docs/Web/CSS',
    ],
    texts: [
      {
        title: 'Seed note 3',
        text: 'Notes from the engineering sync: verify D1 FTS5 indexing before cutting the next release.',
        note: 'Owned by test2',
        highlights: [],
      },
    ],
    assets: [],
    lists: {
      root: 'Workbench',
      child: 'Deep Dives',
      smartTag: 'Engineering Smart',
      smartState: { name: 'Archived Smart', query: 'is:archived' },
    },
  },
} satisfies Record<string, UserDataset>

export const seedUsers = [
  { email: 'test1@example.com', name: 'Seed Test 1', datasetKey: 'test1' as const },
  { email: 'test2@example.com', name: 'Seed Test 2', datasetKey: 'test2' as const },
  { email: 'test3@example.com', name: 'Seed Test 3', datasetKey: null },
] as const
