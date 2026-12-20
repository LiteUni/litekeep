import { describe, expect, it } from 'vitest'
import { getOpenApiDocument } from '../src/app'

describe('openAPI document', () => {
  it('generates a valid serverless OpenAPI spec covering core resources', () => {
    const doc = getOpenApiDocument()

    expect(doc.openapi).toBe('3.0.0')
    expect(doc.info.title).toBe('LiteKeep API')
    expect(doc.info.description?.startsWith('A karakeep fork, focusing on serverless.')).toBe(true)
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/bookmarks',
        '/bookmarks/search',
        '/lists',
        '/tags',
        '/highlights',
        '/assets',
        '/assets/{assetId}',
        '/backups',
        '/feeds',
        '/rules',
        '/prompts',
        '/webhooks',
        '/import-sessions',
        '/invites',
        '/admin/stats',
        '/config',
        '/rss/lists/{listId}',
      ]),
    )
    expect(doc.components?.securitySchemes).toHaveProperty('bearerAuth')
  })
})
