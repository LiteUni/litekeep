import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  fixedExtension: false,
  clean: true,
  banner: {
    js: '#!/usr/bin/env node',
  },
  deps: {
    alwaysBundle: [/^@liteuni\/litekeep-/],
    onlyBundle: false,
  },
})
