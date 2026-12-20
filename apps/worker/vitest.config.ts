import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

const workerRequire = createRequire(import.meta.url)
const wranglerRequire = createRequire(workerRequire.resolve('wrangler'))
const esbuild = wranglerRequire('esbuild') as {
  build: (options: Record<string, unknown>) => Promise<unknown>
}

const prebundledPackages = [
  { specifier: 'metascraper', file: 'metascraper.mjs', mode: 'default' as const },
  { specifier: 'metascraper-amazon', file: 'metascraper-amazon.mjs', mode: 'default' as const },
  { specifier: 'metascraper-author', file: 'metascraper-author.mjs', mode: 'default' as const },
  { specifier: 'metascraper-date', file: 'metascraper-date.mjs', mode: 'default' as const },
  { specifier: 'metascraper-description', file: 'metascraper-description.mjs', mode: 'default' as const },
  { specifier: 'metascraper-image', file: 'metascraper-image.mjs', mode: 'default' as const },
  { specifier: 'metascraper-logo-favicon', file: 'metascraper-logo-favicon.mjs', mode: 'default' as const },
  { specifier: 'metascraper-publisher', file: 'metascraper-publisher.mjs', mode: 'default' as const },
  { specifier: 'metascraper-title', file: 'metascraper-title.mjs', mode: 'default' as const },
  { specifier: 'metascraper-url', file: 'metascraper-url.mjs', mode: 'default' as const },
  { specifier: 'metascraper-x', file: 'metascraper-x.mjs', mode: 'default' as const },
  { specifier: 'defuddle/node', file: 'defuddle-node.mjs', mode: 'defuddle' as const },
]

// Bundle CJS/ESM-mixed packages with esbuild because Vitest's unbundled workerd loader rejects require(esm), JSON import attributes, and bare export tokens
async function buildPrebundleAliases() {
  const outDir = path.join(import.meta.dirname, 'node_modules/.tmp/vitest-prebundle')
  mkdirSync(outDir, { recursive: true })
  const re2Shim = path.join(import.meta.dirname, 'src/shims/re2.ts')

  const aliases: { find: RegExp; replacement: string }[] = [
    { find: /^re2$/, replacement: re2Shim },
    {
      find: /^@qdrant\/js-client-rest$/,
      replacement: path.join(
        import.meta.dirname,
        '../../packages/core/node_modules/@qdrant/js-client-rest/dist/browser/index.js',
      ),
    },
  ]
  await Promise.all(
    prebundledPackages.map(async ({ specifier, file, mode }) => {
      const outfile = path.join(outDir, file)
      const contents =
        mode === 'default'
          ? `import mod from ${JSON.stringify(specifier)}; export default mod;`
          : `export { Defuddle, DefuddleClass } from ${JSON.stringify(specifier)};`
      await esbuild.build({
        stdin: {
          contents,
          resolveDir: import.meta.dirname,
          sourcefile: `${file}-entry.js`,
        },
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'es2022',
        outfile,
        alias: { re2: re2Shim },
        external: [
          'node:*',
          'buffer',
          'events',
          'http',
          'https',
          'net',
          'os',
          'path',
          'stream',
          'string_decoder',
          'tls',
          'url',
          'util',
          'worker_threads',
          'zlib',
        ],
        logLevel: 'silent',
      })
      aliases.push({ find: new RegExp(`^${specifier}$`), replacement: outfile })
    }),
  )
  return aliases
}

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, '../../packages/db/drizzle')
  const [migrations, aliases] = await Promise.all([readD1Migrations(migrationsPath), buildPrebundleAliases()])

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        remoteBindings: false,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    resolve: {
      alias: aliases,
    },
    test: {
      name: 'worker',
      // Isolate worker workerd runs after other projects to avoid parallel cloudflare-pool startup crashes
      fileParallelism: false,
      isolate: false,
      sequence: { groupOrder: 1 },
      clearMocks: true,
      setupFiles: ['./test/setup.ts'],
      include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    },
  }
})
