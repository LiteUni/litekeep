import { Buffer } from 'node:buffer'
import { loadAllPlugins, prepareQueue } from '@liteuni/litekeep-core'
import { getInMemoryDB } from '@liteuni/litekeep-db'
import { createApp } from '../../src/app'
import { createAuth } from '../../src/auth/better-auth'

export const testPngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

let pluginsReady: Promise<void> | undefined

export async function ensureTestRuntime() {
  pluginsReady ??= (async () => {
    await loadAllPlugins()
    await prepareQueue()
  })()
  await pluginsReady
}

export function extractCookieHeader(response: Response): string {
  const setCookies = response.headers.getSetCookie()
  return setCookies.map(cookie => cookie.split(';', 1)[0]).join('; ')
}

export async function createTestServer(options?: { webDistDir?: string | null; disableStatic?: boolean }) {
  await ensureTestRuntime()
  const db = getInMemoryDB(true)
  const auth = createAuth(db)
  const app = createApp({
    db,
    auth,
    disableStatic: options?.disableStatic ?? options?.webDistDir === undefined,
    webDistDir: options?.webDistDir,
    enableLogging: false,
  })

  async function signUp(params: { name: string; email: string; password: string }) {
    const response = await app.request('http://localhost:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
        Host: 'localhost:3000',
      },
      body: JSON.stringify(params),
    })
    const cookie = extractCookieHeader(response)
    const body = (await response.json()) as {
      user?: { id: string; email: string; name: string; role?: string | null }
      message?: string
      code?: string
    }
    return { response, cookie, body }
  }

  return {
    db,
    auth,
    app,
    signUp,
  }
}
