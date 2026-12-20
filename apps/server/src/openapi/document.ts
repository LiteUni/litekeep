import type { ServerVariables } from '../middlewares/context'
import type { OpenAPIHono } from '@hono/zod-openapi'

export const openApiDocumentConfig = {
  openapi: '3.0.0' as const,
  info: {
    version: '1.0.0',
    title: 'LiteKeep API',
    description:
      'LiteKeep is a self-hostable bookmarking and read-it-later service. ' +
      'This API allows you to manage bookmarks, lists, tags, highlights, feeds, assets, and backups programmatically.\n\n' +
      '## Authentication\n\n' +
      'All endpoints require a Bearer token passed in the `Authorization` header. ' +
      'You can generate an API key from the LiteKeep web UI under **Settings > API Keys**.\n\n' +
      '## Pagination\n\n' +
      'List endpoints support cursor-based pagination via `cursor` and `limit` query parameters. ' +
      'The response includes a `nextCursor` field; pass it as the `cursor` parameter to fetch the next page. ' +
      'A `null` value for `nextCursor` indicates there are no more results.\n\n' +
      '## Bookmark Types\n\n' +
      'Bookmarks can be one of three types:\n' +
      '- **link**: A URL bookmark with optional crawled metadata.\n' +
      '- **text**: A plain text note.\n' +
      '- **asset**: An uploaded file (image or PDF).\n\n## Rate Limiting\n\nWhen rate limiting is enabled, the API enforces per-IP request limits. ' +
      'If you exceed the allowed number of requests within the time window, the API returns a `429 Too Many Requests` response with a message indicating how many seconds to wait before retrying.',
  },
  tags: [
    {
      name: 'Bookmarks',
      description:
        'Manage bookmarks: create, retrieve, update, delete, search, and organize bookmarks with tags, lists, highlights, and assets.',
    },
    {
      name: 'Lists',
      description:
        'Manage bookmark lists. Lists can be manual (curated) or smart (query-based). Bookmarks can belong to multiple lists.',
    },
    {
      name: 'Tags',
      description: 'Manage tags for categorizing bookmarks. Tags can be attached by users or automatically by AI.',
    },
    {
      name: 'Highlights',
      description: 'Manage text highlights within bookmarks. Highlights support color coding and optional notes.',
    },
    {
      name: 'Assets',
      description: 'Upload and retrieve binary assets (images, PDFs, screenshots) associated with bookmarks.',
    },
    {
      name: 'Users',
      description: 'Retrieve information and statistics about the currently authenticated user.',
    },
    {
      name: 'Admin',
      description: 'Administrative endpoints for managing users. Requires admin role.',
    },
    {
      name: 'Backups',
      description: 'Create and manage full account backups as downloadable zip archives.',
    },
    {
      name: 'Feeds',
      description:
        'Manage RSS feed subscriptions. Create, update, delete, and trigger fetches for RSS feeds that automatically import bookmarks.',
    },
    {
      name: 'Config',
      description: 'Public client configuration for the LiteKeep instance.',
    },
    {
      name: 'API Keys',
      description: 'Manage, exchange, validate, and revoke API keys.',
    },
    {
      name: 'Rules',
      description: 'Manage bookmark automation rules triggered by events and conditions.',
    },
    {
      name: 'Prompts',
      description: 'Manage custom AI prompts applied during tagging and summarization.',
    },
    {
      name: 'Webhooks',
      description: 'Configure outgoing webhook endpoints for bookmark lifecycle events.',
    },
    {
      name: 'Import Sessions',
      description: 'Create, stage, finalize, and monitor asynchronous bookmark import sessions.',
    },
    {
      name: 'Invites',
      description: 'Admin-managed user invitations and invite acceptance flow.',
    },
    {
      name: 'Problem Reports',
      description: 'Report problems and send feedback to the administrator of the LiteKeep server.',
    },
    {
      name: 'RSS',
      description: 'Public token-authenticated RSS feeds for bookmark lists.',
    },
  ],
  servers: [
    {
      url: '{address}/api/v1',
      variables: {
        address: {
          default: 'http://localhost:3000',
          description: 'The address of the LiteKeep server',
        },
      },
    },
  ],
}

export function registerOpenApiSecurity(app: OpenAPIHono<{ Variables: ServerVariables }>) {
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  })
}
