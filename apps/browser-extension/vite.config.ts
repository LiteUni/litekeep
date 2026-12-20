import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { crx } from '@crxjs/vite-plugin'
import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import manifest from './manifest.json' with { type: 'json' }

export default defineConfig({
  plugins: [
    solid(),
    tailwindcss(),
    crx({
      manifest,
      browser:
        process.env.VITE_BUILD_FIREFOX !== undefined && process.env.VITE_BUILD_FIREFOX !== '' ? 'firefox' : 'chrome',
      contentScripts: {
        // Standalone classic script for on-demand chrome.scripting.executeScript injection
        standaloneFiles: ['src/content-scripts/singlefile-content-script.ts'],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    cors: {
      origin: [/chrome-extension:\/\//],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
