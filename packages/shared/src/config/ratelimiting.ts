export interface RateLimitConfig {
  name: string
  windowMs: number
  maxRequests: number
}

export type RateLimitResult = { allowed: true } | { allowed: false; resetInSeconds: number }

export interface RateLimitClient {
  checkRateLimit: (config: RateLimitConfig, key: string) => RateLimitResult | Promise<RateLimitResult>
  reset: (config: RateLimitConfig, key: string) => void | Promise<void>
  clear: () => void | Promise<void>
}

/** Key authenticated requests by user id so spoofable IP headers cannot bypass user buckets */
export function getRateLimitIdentity(opts: {
  userId?: string | null
  ip?: string | null
  internal?: boolean
}): string | null {
  if (opts.internal) {
    return null
  }
  if (opts.userId !== null && opts.userId !== undefined && opts.userId !== '') {
    return `user:${opts.userId}`
  }
  if (opts.ip !== null && opts.ip !== undefined && opts.ip !== '') {
    return `ip:${opts.ip}`
  }
  return null
}
