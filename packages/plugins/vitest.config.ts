import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'plugins',
    environment: 'node',
    clearMocks: true,
    include: [
      'ratelimit-memory/src/index.test.ts',
      'ratelimit-redis/src/index.test.ts',
      'assetstore-filesystem/src/tests/**/*.test.ts',
      'assetstore-s3/src/tests/**/*.test.ts',
      'search-turbopuffer/src/tests/**/*.test.ts',
      'vectorstore-turbopuffer/src/tests/**/*.test.ts',
    ],
  },
})
