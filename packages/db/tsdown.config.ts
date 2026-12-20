import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'migrate.ts' },
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  dts: false,
  shims: true,
  clean: true,
  deps: {
    alwaysBundle: [/.*/],
    neverBundle: ['better-sqlite3'],
    onlyBundle: false,
  },
})
