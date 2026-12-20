import type { HttpQueueConfig, LitekeepEnv, QueueBinding, QueueMessageBinding } from '@liteuni/litekeep-shared/config'
import { resolveQueueConfig } from '@liteuni/litekeep-shared/config'

const textEncoder = new TextEncoder()

export function createHttpQueue(
  config: Omit<HttpQueueConfig, 'kind' | 'providerName'> & { fetchImpl?: typeof fetch },
): QueueBinding {
  const fetchImpl: typeof fetch = config.fetchImpl ?? (async (input, init) => globalThis.fetch(input, init))

  const send = async (body: unknown, options?: { delaySeconds?: number }): Promise<void> => {
    const headers = new Headers()
    headers.set('Content-Type', 'application/json')
    for (const [name, value] of Object.entries(config.headers)) {
      headers.set(name, value)
    }
    if (config.authToken !== undefined && config.authToken.length > 0 && !headers.has('authorization')) {
      headers.set('Authorization', `Bearer ${config.authToken}`)
    }
    if (config.webhookSecret !== undefined && config.webhookSecret.length > 0) {
      headers.set('X-Queue-Webhook-Secret', config.webhookSecret)
      headers.set('Upstash-Forward-X-Queue-Webhook-Secret', config.webhookSecret)
    }
    if (options?.delaySeconds !== undefined && options.delaySeconds > 0) {
      headers.set('X-Queue-Delay-Seconds', String(options.delaySeconds))
      headers.set('Upstash-Delay', `${options.delaySeconds}s`)
    }

    const response = await fetchImpl(config.endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim().slice(0, 500)
      const status = response.statusText ? `${response.status} ${response.statusText}` : String(response.status)
      throw new Error(
        detail ? `HTTP queue request failed (${status}): ${detail}` : `HTTP queue request failed (${status})`,
      )
    }
  }

  return {
    send,
    async sendBatch(messages: Iterable<QueueMessageBinding>): Promise<void> {
      await Promise.all(
        Array.from(messages, async message =>
          send(message.body, message.delaySeconds !== undefined ? { delaySeconds: message.delaySeconds } : undefined),
        ),
      )
    },
  }
}

export function resolveQueue(env: LitekeepEnv): QueueBinding {
  const config = resolveQueueConfig(env)
  if (!config) {
    throw new Error('Queue is not configured: set QUEUE_HTTP_URL or bind QUEUE')
  }
  if (config.kind === 'cloudflare-queues') {
    return config.binding
  }
  return createHttpQueue(config)
}

/** Sign both values with an ephemeral HMAC key so digest comparison hides input lengths */
export async function verifyQueueWebhookSecret(expectedSecret: string, providedToken: string): Promise<boolean> {
  if (!expectedSecret || !providedToken) {
    return false
  }
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const [expectedDigest, providedDigest] = await Promise.all([
    crypto.subtle.sign('HMAC', key, textEncoder.encode(expectedSecret)),
    crypto.subtle.sign('HMAC', key, textEncoder.encode(providedToken)),
  ])
  const expectedBytes = new Uint8Array(expectedDigest)
  const providedBytes = new Uint8Array(providedDigest)
  let diff = 0
  for (let i = 0; i < expectedBytes.length; i++) {
    diff |= expectedBytes[i] ^ providedBytes[i]
  }
  return diff === 0
}
