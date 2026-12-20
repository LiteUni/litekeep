import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'es2024',
  outDir: 'dist',
  clean: true,
  minify: false,
  sourcemap: true,
  platform: 'neutral',
  deps: {
    neverBundle: ['cloudflare:email', 'node:async_hooks'],
  },
})
