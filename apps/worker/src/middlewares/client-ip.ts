import { getServerConfig } from '@liteuni/litekeep-shared/config'
import ipaddr from 'ipaddr.js'

type ParsedAddress = ipaddr.IPv4 | ipaddr.IPv6
type ParsedCidr = [ParsedAddress, number]

const privateRanges: ParsedCidr[] = [
  ipaddr.parseCIDR('127.0.0.0/8'),
  ipaddr.parseCIDR('10.0.0.0/8'),
  ipaddr.parseCIDR('172.16.0.0/12'),
  ipaddr.parseCIDR('192.168.0.0/16'),
  ipaddr.parseCIDR('::1/128'),
  ipaddr.parseCIDR('fc00::/7'),
]

function parseIpAddress(entry: string): ParsedAddress | null {
  let address = entry.trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address)
  if (bracketed) {
    address = bracketed[1]
  } else if (/^[\d.]+:\d+$/.test(address)) {
    address = address.slice(0, address.lastIndexOf(':'))
  }
  if (!ipaddr.isValid(address)) {
    return null
  }
  const parsed = ipaddr.parse(address)
  if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
    return (parsed as ipaddr.IPv6).toIPv4Address()
  }
  return parsed
}

/** Builds CIDR matchers from TRUSTED_PROXIES entries */
export function buildTrustedProxies(entries: string[]): ParsedCidr[] {
  const list: ParsedCidr[] = []
  for (const entry of entries) {
    if (entry === 'none') {
      continue
    }
    if (entry === 'private') {
      list.push(...privateRanges)
      continue
    }
    if (entry.includes('/')) {
      list.push(ipaddr.parseCIDR(entry))
      continue
    }
    const parsed = parseIpAddress(entry)
    if (parsed !== null) {
      list.push([parsed, parsed.kind() === 'ipv4' ? 32 : 128])
    }
  }
  return list
}

function isTrustedProxy(address: ParsedAddress, proxies: ParsedCidr[]): boolean {
  return proxies.some(([network, prefixLength]) => {
    if (address.kind() !== network.kind()) {
      return false
    }
    return address.match(network, prefixLength)
  })
}

function resolveForwardedClientIp(headerValue: string, proxies: ParsedCidr[]): string | null {
  const entries = headerValue.split(',')
  let rightMost: string | null = null
  for (let i = entries.length - 1; i >= 0; i--) {
    const parsed = parseIpAddress(entries[i])
    if (parsed === null) {
      break
    }
    const formatted = parsed.toString()
    if (!isTrustedProxy(parsed, proxies)) {
      return formatted
    }
    rightMost ??= formatted
  }
  return rightMost
}

/** Resolves the client IP prioritizing CF-Connecting-IP, X-Nf-Client-Connection-Ip, X-Vercel-Forwarded-For, then X-Forwarded-For */
export function getClientIp(
  headers: Headers | undefined,
  proxies: ParsedCidr[] = buildTrustedProxies(getServerConfig().trustedProxies),
  remoteAddress?: string | null,
): string | null {
  const edgeHeaderNames = ['cf-connecting-ip', 'x-nf-client-connection-ip'] as const
  for (const name of edgeHeaderNames) {
    const value = headers?.get(name)
    if (value !== undefined && value !== null && value.trim().length > 0) {
      const parsed = parseIpAddress(value)
      if (parsed !== null) {
        return parsed.toString()
      }
    }
  }

  const forwardedHeader = ['x-vercel-forwarded-for', 'x-forwarded-for']
    .map(name => headers?.get(name))
    .find(value => value !== undefined && value !== null && value.trim().length > 0)
  if (forwardedHeader === undefined || forwardedHeader === null) {
    if (remoteAddress !== undefined && remoteAddress !== null && remoteAddress.length > 0) {
      return parseIpAddress(remoteAddress)?.toString() ?? null
    }
    return null
  }

  return resolveForwardedClientIp(forwardedHeader, proxies)
}
