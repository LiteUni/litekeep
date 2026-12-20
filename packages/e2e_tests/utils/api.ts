import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import * as process from 'node:process'
import { createLitekeepClient } from '@liteuni/litekeep-sdk'

function getBaseUrl(port = process.env.LITEKEEP_PORT): string {
  return `http://localhost:${port}`
}

export function getApiClient(apiKey?: string, port = process.env.LITEKEEP_PORT) {
  return createLitekeepClient({
    baseUrl: `${getBaseUrl(port)}/api/v1`,
    headers:
      apiKey !== undefined && apiKey.length > 0
        ? {
            authorization: `Bearer ${apiKey}`,
          }
        : undefined,
  })
}

export type LitekeepClient = ReturnType<typeof getApiClient>

export function requireData<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (!result.response.ok || result.data === undefined) {
    throw new Error(`API request failed (${result.response.status}): ${JSON.stringify(result.error)}`)
  }
  return result.data
}

export function ensureOk(result: { error?: unknown; response: Response }): void {
  if (!result.response.ok) {
    throw new Error(`API request failed (${result.response.status}): ${JSON.stringify(result.error)}`)
  }
}

export function getAuthHeader(apiKey: string) {
  return {
    'Content-Type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  }
}

export async function uploadTestAsset(apiKey: string, port: number | string, file: File) {
  const formData = new FormData()
  formData.append('file', file)

  const response = await fetch(`${getBaseUrl(String(port))}/api/v1/assets`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
    },
    body: formData,
  })

  if (!response.ok) {
    throw new Error(`Failed to upload asset: ${response.statusText}`)
  }

  return response.json() as Promise<{
    assetId: string
    contentType: string
    size: number
    fileName: string
  }>
}

/** Signs up through better-auth's endpoint, the same way the web app does */
export async function signUpUser(
  input: {
    name: string
    email: string
    password: string
  },
  port = process.env.LITEKEEP_PORT,
): Promise<void> {
  const baseUrl = getBaseUrl(port)
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Node fetch omits Origin, which better-auth CSRF protection checks
      Origin: baseUrl,
    },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    throw new Error(`Failed to sign up ${input.email}: ${response.status} ${await response.text()}`)
  }
}

export async function exchangeApiKey(
  input: {
    email: string
    password: string
    keyName: string
    scopes?: ZApiKeyScope[]
  },
  port = process.env.LITEKEEP_PORT,
) {
  const client = getApiClient(undefined, port)
  return requireData(
    await client.POST('/api-keys/exchange', {
      body: input,
    }),
  )
}

export async function fetchPublicApi<T>(
  apiPath: string,
  port = process.env.LITEKEEP_PORT,
): Promise<{ status: number; ok: boolean; data?: T; errorText?: string }> {
  const response = await fetch(`${getBaseUrl(port)}${apiPath}`)
  if (!response.ok) {
    return { status: response.status, ok: false, errorText: await response.text() }
  }
  return {
    status: response.status,
    ok: true,
    data: (await response.json()) as T,
  }
}

export async function createTestUser(scopes?: ZApiKeyScope[], port = process.env.LITEKEEP_PORT): Promise<string> {
  const random = Math.random().toString(36).slice(2, 9)
  const email = `testuser+${random}@example.com`

  await signUpUser(
    {
      name: 'Test User',
      email,
      password: 'test1234',
    },
    port,
  )

  const { key } = await exchangeApiKey(
    {
      email,
      password: 'test1234',
      keyName: 'test-key',
      scopes,
    },
    port,
  )

  if (scopes === undefined || scopes.includes('fullaccess') || scopes.includes('users:readwrite')) {
    const authedClient = getApiClient(key, port)
    ensureOk(
      await authedClient.PATCH('/users/me/settings', {
        body: {
          autoTaggingEnabled: false,
          autoSummarizationEnabled: false,
        },
      }),
    )
  }

  return key
}
