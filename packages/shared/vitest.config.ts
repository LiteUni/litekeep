import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'shared',
    environment: 'node',
    clearMocks: true,
    include: ['src/**/*.test.ts'],
  },
})
