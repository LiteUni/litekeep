import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    clearMocks: true,
    setupFiles: ['./test/setup-queues.ts'],
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
})
