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
      'packages/core',
      'apps/worker',
      nodeProject('vercel', 'apps/vercel', ['src/**/*.test.ts', 'test/**/*.test.ts']),
      nodeProject('netlify', 'apps/netlify', ['src/**/*.test.ts', 'test/**/*.test.ts']),
      'apps/web',
      'apps/browser-extension',
      nodeProject('cli', 'apps/cli', ['src/**/*.test.ts', 'test/**/*.test.ts']),
      nodeProject('mcp', 'apps/mcp', ['src/**/*.test.ts', 'test/**/*.test.ts']),
    ],
  },
})
