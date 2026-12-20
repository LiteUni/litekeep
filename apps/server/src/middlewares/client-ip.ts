import net from 'node:net'
import serverConfig from '@liteuni/litekeep-shared/config'

// Loopback and private-network ranges used by the "private" keyword in TRUSTED_PROXIES
const privateRanges: [string, number, 'ipv4' | 'ipv6'][] = [
  ['127.0.0.0', 8, 'ipv4'],
  ['10.0.0.0', 8, 'ipv4'],
  ['172.16.0.0', 12, 'ipv4'],
  ['192.168.0.0', 16, 'ipv4'],
  ['::1', 128, 'ipv6'],
  ['fc00::', 7, 'ipv6'],
]

/** Builds a BlockList from TRUSTED_PROXIES entries */
export function buildTrustedProxies(entries: string[]): net.BlockList {
  const list = new net.BlockList()
  for (const entry of entries) {
    if (entry === 'none') {
      continue
    }
    if (entry === 'private') {
      for (const [address, prefix, type] of privateRanges) {
        list.addSubnet(address, prefix, type)
      }
      continue
    }
    const [address, prefix] = entry.split('/')
    const type = net.isIPv4(address) ? 'ipv4' : 'ipv6'
    if (prefix === undefined) {
      list.addAddress(address, type)
    } else {
      list.addSubnet(address, Number(prefix), type)
    }
  }
  return list
}

function parseAddress(entry: string): string | null {
  let address = entry.trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address)
  if (bracketed) {
    address = bracketed[1]
  } else if (/^[\d.]+:\d+$/.test(address)) {
    address = address.slice(0, address.lastIndexOf(':'))
  }
  if (!net.isIP(address)) {
    return null
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  return mapped ? mapped[1] : address
}

let trustedProxies: net.BlockList | undefined

/** Resolves the client IP from X-Forwarded-For, walking from the right past trusted proxies */
export function getClientIp(
  headers: Headers | undefined,
  proxies: net.BlockList = (trustedProxies ??= buildTrustedProxies(serverConfig.trustedProxies)),
  remoteAddress?: string | null,
): string | null {
  const forwardedFor = headers?.get('x-forwarded-for')
  if (forwardedFor === undefined || forwardedFor === null || forwardedFor.length === 0) {
    return remoteAddress !== undefined && remoteAddress !== null && remoteAddress.length > 0
      ? parseAddress(remoteAddress)
      : null
  }
  const entries = forwardedFor.split(',')
  let rightMost: string | null = null
  for (let i = entries.length - 1; i >= 0; i--) {
    const address = parseAddress(entries[i])
    if (address === null) {
      break
    }
    if (!proxies.check(address, net.isIPv4(address) ? 'ipv4' : 'ipv6')) {
      return address
    }
    rightMost ??= address
  }
  return rightMost
}
