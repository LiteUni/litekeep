import { describe, expect, it, vi } from 'vitest'
import { createApiV1App, getOpenApiDocument } from '../src/app'
import { createTestServer } from './support/app-harness'

await vi.hoisted(async () => {
  await import('./support/test-env')
})

function collectOperationIds(paths: Record<string, object>): string[] {
  const operationIds: string[] = []
  for (const pathItem of Object.values(paths)) {
    for (const operation of Object.values(pathItem)) {
      if (typeof operation === 'object' && operation !== null) {
        const operationId: unknown = Reflect.get(operation, 'operationId')
        if (typeof operationId === 'string') {
          operationIds.push(operationId)
        }
      }
    }
  }
  return operationIds
}

describe('openapi specification and validation hooks', () => {
  it('generates the complete 153-operation OpenAPI 3.0.0 spec directly from /api/v1 routes', async () => {
    const doc = getOpenApiDocument()
    const pathEntries = Object.entries(doc.paths)
    const operationIds = collectOperationIds(doc.paths)

    expect(doc.openapi).toBe('3.0.0')
    expect(doc.servers).toEqual([
      {
        url: '{address}/api/v1',
        variables: {
          address: {
            default: 'http://localhost:3000',
            description: 'The address of the LiteKeep server',
          },
        },
      },
    ])
    expect(operationIds).toHaveLength(153)
    expect(new Set(operationIds).size).toBe(153)
    expect(pathEntries.every(([pathKey]) => !pathKey.startsWith('/api/v1'))).toBe(true)
    expect(doc.components?.securitySchemes).toEqual({
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    })

    const schemaNames = Object.keys(doc.components?.schemas ?? {})
    expect(schemaNames).toEqual(
      expect.arrayContaining([
        'Bookmark',
        'List',
        'Tag',
        'Highlight',
        'Error',
        'AdminBookmarkDebugInfo',
        'RuleEngineRule',
        'RuleEngineCondition',
        'ImportStagingBookmark',
      ]),
    )

    const v1 = createApiV1App()
    const configRes = await v1.request('http://localhost:3000/config')
    expect(configRes.status).toBe(200)
  })

  it('preserves structured 400 validation errors and allows empty optional JSON bodies with JSON Content-Type', async () => {
    const { app, signUp } = await createTestServer()
    const { cookie } = await signUp({
      name: 'OpenAPI Test User',
      email: 'openapi@example.com',
      password: 'password123',
    })

    const badQuery = await app.request('http://localhost:3000/api/v1/bookmarks?archived=invalid', {
      headers: { Cookie: cookie },
    })
    expect(badQuery.status).toBe(400)
    const badQueryBody = (await badQuery.json()) as {
      code: string
      message: string
      error: string
      issues: unknown[]
    }
    expect(badQueryBody.code).toBe('BAD_REQUEST')
    expect(badQueryBody.message.length).toBeGreaterThan(0)
    expect(badQueryBody.error).toBe(badQueryBody.message)
    expect(badQueryBody.issues.length).toBeGreaterThan(0)

    const created = await app.request('http://localhost:3000/api/v1/bookmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ type: 'link', url: 'https://example.com/recrawl-test' }),
    })
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as { id: string }

    const recrawlRes = await app.request(`http://localhost:3000/api/v1/bookmarks/${id}/recrawl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
    })
    expect(recrawlRes.status).toBe(204)
  })
})
