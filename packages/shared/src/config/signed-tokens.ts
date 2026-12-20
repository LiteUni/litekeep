import { z } from 'zod'

const zTokenPayload = z.object({
  payload: z.unknown(),
  expiresAt: z.number(),
})

const zSignedTokenPayload = z.object({
  payload: zTokenPayload,
  signature: z.string(),
})

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[\da-f]+$/i.test(hex)) {
    return null
  }
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2))
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

function encodeBase64Utf8(value: string): string {
  const bytes = textEncoder.encode(value)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return textDecoder.decode(bytes)
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/** Returns expiry epoch aligned to the interval, skipping ahead when inside the grace period */
export function getAlignedExpiry(intervalSeconds: number, gracePeriodSeconds: number, now: Date = new Date()): number {
  const ms = now.getTime()
  const intervalMs = intervalSeconds * 1000
  const nextIntervalTime = Math.floor(ms / intervalMs) * intervalMs + intervalMs
  const timeLeft = nextIntervalTime - ms
  return timeLeft < gracePeriodSeconds * 1000 ? nextIntervalTime + intervalMs : nextIntervalTime
}

export type SignedTokenPayload = z.infer<typeof zSignedTokenPayload>

export async function createSignedToken(payload: unknown, secret: string, expiryEpoch?: number): Promise<string> {
  const expiresAt = expiryEpoch ?? Date.now() + 5 * 60 * 1000
  const toBeSigned: z.infer<typeof zTokenPayload> = { payload, expiresAt }
  const key = await importHmacKey(secret)
  const signatureBytes = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    textEncoder.encode(JSON.stringify(toBeSigned)),
  )
  const tokenData: SignedTokenPayload = {
    payload: toBeSigned,
    signature: bytesToHex(new Uint8Array(signatureBytes)),
  }
  return encodeBase64Utf8(JSON.stringify(tokenData))
}

export async function verifySignedToken<T>(
  token: string,
  secret: string,
  schema: z.ZodSchema<T>,
): Promise<{ payload: T; expiresAt: number } | null> {
  try {
    const tokenData = zSignedTokenPayload.parse(JSON.parse(decodeBase64Utf8(token)))
    const signatureBytes = hexToBytes(tokenData.signature)
    if (signatureBytes === null) {
      return null
    }
    const key = await importHmacKey(secret)
    const isValid = await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      signatureBytes,
      textEncoder.encode(JSON.stringify(tokenData.payload)),
    )
    if (!isValid || Date.now() > tokenData.payload.expiresAt) {
      return null
    }
    return {
      payload: schema.parse(tokenData.payload.payload),
      expiresAt: tokenData.payload.expiresAt,
    }
  } catch {
    return null
  }
}
