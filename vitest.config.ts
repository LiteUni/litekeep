import { defineConfig } from 'vitest/config'

function nodeProject(name: string, root: string, include: string[]) {
  return {
    test: {
      name,
      root,
      environment: 'node',
      clearMocks: true,
      include,
      exclude: ['**/node_modules/**', '**/dist/**'],
    },
  }
}

export default defineConfig({
  test: {
    projects: [
      'packages/shared',
      'packages/plugins',
      'packages/core',
      nodeProject('server', 'apps/server', ['src/**/*.test.ts', 'test/**/*.test.ts']),
      nodeProject('workers', 'apps/workers', ['**/*.test.ts']),
      'apps/web',
      'apps/browser-extension',
      nodeProject('cli', 'apps/cli', ['src/**/*.test.ts', 'test/**/*.test.ts']),
      nodeProject('mcp', 'apps/mcp', ['src/**/*.test.ts', 'test/**/*.test.ts']),
    ],
  },
})
