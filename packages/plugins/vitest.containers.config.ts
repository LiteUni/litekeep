import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'plugins-containers',
    environment: 'node',
    globalSetup: [
      './queue-restate/src/tests/setup/startContainers.ts',
      './ratelimit-redis/src/tests/setup/startContainers.ts',
    ],
    teardownTimeout: 30000,
    include: ['queue-restate/src/tests/**/*.test.ts', 'ratelimit-redis/src/tests/**/*.test.ts'],
    testTimeout: 60000,
  },
})
