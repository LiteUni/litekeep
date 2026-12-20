import type { SignedTokenPayload } from './signed-tokens'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createSignedToken, getAlignedExpiry, verifySignedToken } from './signed-tokens'

const secret = 'secret'

function decodeToken(token: string): SignedTokenPayload {
  const binary = atob(token)
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes)) as SignedTokenPayload
}

function encodeToken(payload: SignedTokenPayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

describe('getAlignedExpiry', () => {
  it('should align to next interval when within grace period', () => {
    const now = new Date('2023-01-01T12:29:30Z')
    const expiry = getAlignedExpiry(1800, 60, now)
    expect(expiry).toBe(new Date('2023-01-01T13:00:00Z').getTime())
  })

  it('should align to current interval when outside grace period', () => {
    const now = new Date('2023-01-01T12:10:01Z')
    const expiry = getAlignedExpiry(1800, 60, now)
    expect(expiry).toBe(new Date('2023-01-01T12:30:00Z').getTime())
  })

  it('should handle exact interval boundary', () => {
    const now = new Date('2023-01-01T12:00:00Z')
    const expiry = getAlignedExpiry(1800, 60, now)
    expect(expiry).toBe(new Date('2023-01-01T12:30:00Z').getTime())
  })
})

describe('signed tokens', () => {
  const testSchema = z
    .object({
      id: z.string(),
      name: z.string(),
    })
    .strict()

  const testPayload = {
    id: '123',
    name: 'John',
  }

  it('should create and verify valid token', async () => {
    const expiresAt = Date.now() + 60_000
    const token = await createSignedToken(testPayload, secret, expiresAt)
    const verified = await verifySignedToken(token, secret, testSchema)
    expect(verified).toEqual({ payload: testPayload, expiresAt })
  })

  it('should support utf-8 payloads', async () => {
    const expiresAt = Date.now() + 60_000
    const payload = { id: '456', name: '中文🎉' }
    const token = await createSignedToken(payload, secret, expiresAt)
    expect(await verifySignedToken(token, secret, testSchema)).toEqual({ payload, expiresAt })
  })

  it('should return null for expired token', async () => {
    const token = await createSignedToken(testPayload, secret, Date.now() - 1000)
    expect(await verifySignedToken(token, secret, testSchema)).toBeNull()
  })

  it('should return null for invalid signature', async () => {
    const token = await createSignedToken(testPayload, secret)
    const decoded = decodeToken(token)
    decoded.signature = `${decoded.signature[0] === '0' ? '1' : '0'}${decoded.signature.slice(1)}`
    expect(await verifySignedToken(encodeToken(decoded), secret, testSchema)).toBeNull()
  })

  it('should return null for a malformed signature', async () => {
    const token = await createSignedToken(testPayload, secret)
    const decoded = decodeToken(token)
    decoded.signature = 'not-a-hex-signature'
    expect(await verifySignedToken(encodeToken(decoded), secret, testSchema)).toBeNull()
  })

  it("should return null if payload doesn't match schema", async () => {
    const invalidPayload = { ...testPayload, extra: 'field' }
    const token = await createSignedToken(invalidPayload, secret)
    expect(await verifySignedToken(token, secret, testSchema)).toBeNull()
  })

  it('should fail with different signing secrets', async () => {
    const token = await createSignedToken(testPayload, 'ONE SECRET')
    expect(await verifySignedToken(token, 'ANOTHER SECRET', testSchema)).toBeNull()
  })
})
