import assert from 'node:assert'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RateLimiter } from './index'

describe('rateLimiter', () => {
  let rateLimiter: RateLimiter

  beforeEach(() => {
    rateLimiter = new RateLimiter()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rateLimiter.clear()
  })

  describe('checkRateLimit', () => {
    it('should allow requests within rate limit', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 3,
      }

      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user1')
      const result3 = await rateLimiter.checkRateLimit(config, 'user1')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
      expect(result3.allowed).toBe(true)
    })

    it('should block requests exceeding rate limit', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 2,
      }

      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user1')
      const result3 = await rateLimiter.checkRateLimit(config, 'user1')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
      expect(result3.allowed).toBe(false)
      assert(!result3.allowed)
      expect(result3.resetInSeconds).toBeGreaterThan(0)
    })

    it('should reset after window expires', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 2,
      }

      // First two requests allowed
      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)

      // Third request blocked
      const result3 = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result3.allowed).toBe(false)

      // Advance time past the window
      vi.advanceTimersByTime(61000)

      // Should allow request after window reset
      const result4 = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result4.allowed).toBe(true)
    })

    it('should isolate rate limits by identifier', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user2')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
    })

    it('should isolate rate limits by key', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      const result1 = await rateLimiter.checkRateLimit(config, 'user1:/api/v1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user1:/api/v2')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
    })

    it('should isolate rate limits by config name', async () => {
      const config1 = {
        name: 'api',
        windowMs: 60000,
        maxRequests: 1,
      }
      const config2 = {
        name: 'auth',
        windowMs: 60000,
        maxRequests: 1,
      }

      const result1 = await rateLimiter.checkRateLimit(config1, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config2, 'user1')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
    })

    it('should calculate correct resetInSeconds', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // First request allowed
      await rateLimiter.checkRateLimit(config, 'user1')

      // Advance time by 30 seconds
      vi.advanceTimersByTime(30000)

      // Second request blocked
      const result = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result.allowed).toBe(false)
      // Should have ~30 seconds remaining
      assert(!result.allowed)
      expect(result.resetInSeconds).toBeGreaterThan(29)
      expect(result.resetInSeconds).toBeLessThanOrEqual(30)
    })

    it('should allow empty key', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      const result = await rateLimiter.checkRateLimit(config, '')
      expect(result.allowed).toBe(true)
    })
  })

  describe('reset', () => {
    it('should reset rate limit for specific identifier', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // Use up the limit
      await rateLimiter.checkRateLimit(config, 'user1')
      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result1.allowed).toBe(false)

      // Reset the limit
      await rateLimiter.reset(config, 'user1')

      // Should allow request again
      const result2 = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result2.allowed).toBe(true)
    })

    it('should reset rate limit for specific key', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // Use up the limit for key1
      await rateLimiter.checkRateLimit(config, 'user1:/path1')
      const result1 = await rateLimiter.checkRateLimit(config, 'user1:/path1')
      expect(result1.allowed).toBe(false)

      // Reset only key1
      await rateLimiter.reset(config, 'user1:/path1')

      // key1 should be allowed
      const result2 = await rateLimiter.checkRateLimit(config, 'user1:/path1')
      expect(result2.allowed).toBe(true)
    })

    it('should not affect other identifiers', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // Use up limits for both users
      await rateLimiter.checkRateLimit(config, 'user1')
      await rateLimiter.checkRateLimit(config, 'user2')

      // Reset only user1
      await rateLimiter.reset(config, 'user1')

      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user2')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(false)
    })
  })

  describe('clear', () => {
    it('should clear all rate limits', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // Use up limits for multiple users
      await rateLimiter.checkRateLimit(config, 'user1')
      await rateLimiter.checkRateLimit(config, 'user2')

      // Clear all limits
      await rateLimiter.clear()

      // All should be allowed
      const result1 = await rateLimiter.checkRateLimit(config, 'user1')
      const result2 = await rateLimiter.checkRateLimit(config, 'user2')

      expect(result1.allowed).toBe(true)
      expect(result2.allowed).toBe(true)
    })
  })

  describe('cleanup', () => {
    it('should cleanup expired entries', async () => {
      const config = {
        name: 'test',
        windowMs: 60000,
        maxRequests: 1,
      }

      // Create an entry
      await rateLimiter.checkRateLimit(config, 'user1')

      // Advance time past window + cleanup interval
      vi.advanceTimersByTime(61000 + 60000)

      // Entry should be cleaned up and new request allowed
      const result = await rateLimiter.checkRateLimit(config, 'user1')
      expect(result.allowed).toBe(true)
    })
  })
})
