import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['index.ts', 'scripts/parseHtmlSubprocess.ts', 'scripts/parsePdfSubprocess.ts'],
  format: 'esm',
  target: 'node22',
  outDir: 'dist',
  fixedExtension: false,
  clean: true,
  minify: false,
  sourcemap: true,
  platform: 'node',
  shims: true,
  deps: {
    alwaysBundle: [/^@liteuni\/litekeep-/],
    neverBundle: ['better-sqlite3', 'liteque', 'sharp', /^tiktoken/],
    onlyBundle: false,
  },
})
