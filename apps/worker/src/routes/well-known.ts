import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { Hono } from 'hono'

const apiCatalogProfile = 'https://www.rfc-editor.org/info/rfc9727'
const apiDocumentationUrl = 'https://github.com/LiteUni/litekeep'
const openApiSpecUrl =
  'https://raw.githubusercontent.com/LiteUni/litekeep/refs/heads/main/packages/open-api/litekeep-openapi-spec.json'
const securityTxtExpiry = '2027-08-01T00:00:00Z'
const changePasswordPath = '/settings/info#security'

function apiCatalogUrl(publicUrl: string) {
  return `${publicUrl}/.well-known/api-catalog`
}

function apiCatalogHeaders(publicUrl: string) {
  return {
    'Cache-Control': 'public, max-age=3600',
    'Content-Type': `application/linkset+json; profile="${apiCatalogProfile}"`,
    Link: `<${apiCatalogUrl(publicUrl)}>; rel="api-catalog"`,
  }
}

export const wellKnownRoute = new Hono<{ Bindings: LitekeepEnv }>()
  .get('/api-catalog', c => {
    const publicUrl = getServerConfig(c.env).publicUrl
    const apiBaseUrl = `${publicUrl}/api/v1`
    const catalog = {
      linkset: [
        {
          anchor: apiCatalogUrl(publicUrl),
          item: [{ href: apiBaseUrl }],
        },
        {
          anchor: apiBaseUrl,
          'service-desc': [
            {
              href: openApiSpecUrl,
              type: 'application/json',
            },
          ],
          'service-doc': [
            {
              href: apiDocumentationUrl,
              type: 'text/html',
            },
          ],
          status: [
            {
              href: `${publicUrl}/api/health`,
              type: 'application/json',
            },
          ],
        },
      ],
    }

    return c.body(JSON.stringify(catalog), 200, apiCatalogHeaders(publicUrl))
  })
  .on('HEAD', '/api-catalog', c => {
    return c.body(null, 200, apiCatalogHeaders(getServerConfig(c.env).publicUrl))
  })
  .get('/change-password', () => {
    return new Response(null, {
      status: 302,
      headers: {
        'Cache-Control': 'no-store',
        Location: changePasswordPath,
      },
    })
  })
  .get('/security.txt', c => {
    const publicUrl = getServerConfig(c.env).publicUrl
    const canonicalUrl = new URL('/.well-known/security.txt', publicUrl)
    const lines = [
      'Contact: mailto:security@litekeep.app',
      `Expires: ${securityTxtExpiry}`,
      ...(canonicalUrl.protocol === 'https:' ? [`Canonical: ${canonicalUrl.toString()}`] : []),
      'Preferred-Languages: en',
    ]

    return new Response(`${lines.join('\n')}\n`, {
      headers: {
        'Cache-Control': 'public, max-age=3600',
        'Content-Type': 'text/plain; charset=utf-8',
      },
    })
  })
