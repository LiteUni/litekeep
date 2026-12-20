import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  fixedExtension: false,
  clean: true,
  deps: {
    alwaysBundle: [/^@liteuni\/litekeep-/],
    neverBundle: ['better-sqlite3', 'liteque', 'sharp', /^tiktoken/],
    onlyBundle: false,
  },
})
