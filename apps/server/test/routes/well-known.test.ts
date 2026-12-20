import { describe, expect, it } from 'vitest'
import { wellKnownRoute } from '../../src/routes/well-known'

describe('well-known routes', () => {
  it('serves security.txt with the required fields', async () => {
    const response = await wellKnownRoute.request(
      'http://localhost/.well-known/security.txt'.replace('/.well-known', ''),
    )
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    expect(body).toContain('Contact: mailto:security@litekeep.app\n')
    expect(body).toContain('Expires: 2027-08-01T00:00:00Z\n')
    expect(body).toContain('Preferred-Languages: en\n')
  })

  it('redirects password managers to account security settings', async () => {
    const response = await wellKnownRoute.request('http://localhost/change-password')

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/settings/info#security')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('serves an RFC 9727 API catalog', async () => {
    const response = await wellKnownRoute.request('http://localhost/api-catalog')
    const body = (await response.json()) as {
      linkset: {
        anchor: string
        item?: { href: string }[]
      }[]
    }

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe(
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    )
    expect(response.headers.get('Link')).toContain('rel="api-catalog"')
    expect(body.linkset[0]?.item?.[0]?.href).toBe('http://localhost:3000/api/v1')
  })

  it('serves API catalog headers for HEAD requests', async () => {
    const response = await wellKnownRoute.request('http://localhost/api-catalog', { method: 'HEAD' })

    expect(response.status).toBe(200)
    expect(response.headers.get('Link')).toContain('rel="api-catalog"')
    expect(await response.text()).toBe('')
  })
})
