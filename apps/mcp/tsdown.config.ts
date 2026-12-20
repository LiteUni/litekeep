import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  fixedExtension: false,
  clean: true,
  sourcemap: true,
  banner: {
    js: '#!/usr/bin/env node',
  },
  define: {
    __litekeepMcpVersion__: JSON.stringify(packageJson.version),
  },
  deps: {
    // Private workspace package is not published to npm
    alwaysBundle: ['@liteuni/litekeep-shared'],
    onlyBundle: false,
  },
})
