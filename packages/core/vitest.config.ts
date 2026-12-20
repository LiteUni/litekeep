import path from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, '../db/drizzle')
  const migrations = await readD1Migrations(migrationsPath)

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    resolve: {
      alias: [
        {
          find: /^@qdrant\/js-client-rest$/,
          replacement: path.join(import.meta.dirname, 'node_modules/@qdrant/js-client-rest/dist/browser/index.js'),
        },
      ],
    },
    test: {
      clearMocks: true,
      setupFiles: ['./test/setup-queues.ts'],
      include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    },
  }
})
