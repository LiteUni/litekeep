import process from 'node:process'
import { fileURLToPath } from 'node:url'
import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const rootDir = fileURLToPath(new URL('../..', import.meta.url))
  const env = loadEnv(mode, rootDir, '')
  const configuredPort = (env.BACKEND_PORT ?? process.env.BACKEND_PORT ?? '').trim()
  const backendPort = configuredPort === '' ? '3000' : configuredPort
  const backendOrigin = `http://127.0.0.1:${backendPort}`

  return {
    plugins: [solid(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: backendOrigin,
          changeOrigin: true,
        },
        '/.well-known': {
          target: backendOrigin,
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
  }
})
