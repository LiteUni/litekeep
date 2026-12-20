export function truncateUrl(url: string): string {
  return url.length > 100 ? `${url.slice(0, 100)}...` : url
}

export function normalizeContentType(header: string | null): string | null {
  if (header === null || header.length === 0) {
    return null
  }
  return header.split(';', 1)[0].trim().toLowerCase()
}

export function shouldRetryCrawlStatusCode(statusCode: number | null): boolean {
  if (statusCode === null) {
    return false
  }
  return statusCode === 403 || statusCode === 429 || statusCode >= 500
}
