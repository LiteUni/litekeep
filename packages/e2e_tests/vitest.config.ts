/// <reference types="vitest" />

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@': rootDir,
    },
  },
  test: {
    globalSetup: ['./setup/startContainers.ts', './setup/seed.ts'],
    teardownTimeout: 30000,
    include: ['tests/**/*.test.ts'],
    testTimeout: 60000,
    env: {
      BETTER_AUTH_SECRET: 'secret',
    },
  },
})
