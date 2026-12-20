import type { MiddlewareHandler } from 'hono'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { serveStatic } from '@hono/node-server/serve-static'

/** Resolves the built SPA web directory when WEB_DIST_DIR or ../web/dist exists */
export function resolveWebDistDir(explicitDir?: string): string | null {
  const candidates =
    explicitDir !== undefined && explicitDir.length > 0
      ? [path.resolve(explicitDir)]
      : process.env.WEB_DIST_DIR !== undefined && process.env.WEB_DIST_DIR.length > 0
        ? [path.resolve(process.env.WEB_DIST_DIR)]
        : [
            path.resolve(process.cwd(), '../web/dist'),
            path.resolve(import.meta.dirname, '../../web/dist'),
            path.resolve(import.meta.dirname, '../web/dist'),
          ]

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir
    }
  }
  return null
}

/** Serves static SPA assets and falls back non-API GET requests to index.html */
export function createSpaStaticMiddleware(webDistDir: string): MiddlewareHandler {
  const serveAssets = serveStatic({ root: webDistDir })
  const serveIndex = serveStatic({ path: path.join(webDistDir, 'index.html') })

  return async (c, next) => {
    const reqPath = c.req.path
    if (
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath === '/.well-known' ||
      reqPath.startsWith('/.well-known/')
    ) {
      return next()
    }

    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return next()
    }

    const assetResponse = await serveAssets(c, async () => {})
    if (assetResponse !== undefined) {
      return assetResponse
    }

    c.header('Cache-Control', 'no-cache')
    return serveIndex(c, next)
  }
}
