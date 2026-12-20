type ClientOs = 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'other'

function getClientOs(): ClientOs {
  if (typeof navigator === 'undefined') {
    return 'other'
  }
  const ua = navigator.userAgent.toLowerCase()
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) {
    return 'ios'
  }
  if (ua.includes('android')) {
    return 'android'
  }
  if (ua.includes('mac')) {
    return 'mac'
  }
  if (ua.includes('win')) {
    return 'windows'
  }
  if (ua.includes('linux')) {
    return 'linux'
  }
  return 'other'
}

export function isAppleDevice(): boolean {
  const os = getClientOs()
  return os === 'mac' || os === 'ios'
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const scaled = bytes / 1024 ** exponent
  return `${exponent === 0 ? scaled : scaled.toFixed(decimals)} ${units[exponent]}`
}

export function formatShortDate(input: string | Date): string {
  const date = typeof input === 'string' ? new Date(input) : input
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

export function canGoBackInApp(): boolean {
  if (typeof window === 'undefined' || window.history.length <= 1) {
    return false
  }
  if (document.referrer.length === 0) {
    return true
  }
  try {
    return new URL(document.referrer).origin === window.location.origin
  } catch {
    return false
  }
}
