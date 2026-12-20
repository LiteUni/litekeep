import type { OpenAPIHono } from '@hono/zod-openapi'
import { z } from '@hono/zod-openapi'
import { zAdminUserSchema } from '@liteuni/litekeep-shared/schemas/admin'
import { zApiKeyScopeSchema } from '@liteuni/litekeep-shared/schemas/api-keys'
import { zBookmarkSchema } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { zFeedSchema } from '@liteuni/litekeep-shared/schemas/feeds'
import { zHighlightSchema, zHighlightWithBookmarkSchema } from '@liteuni/litekeep-shared/schemas/highlights'
import {
  zImportSessionBookmarkStatusSchema,
  zImportSessionWithStatsSchema,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import { zBookmarkListSchema } from '@liteuni/litekeep-shared/schemas/lists'
import { zPromptSchema } from '@liteuni/litekeep-shared/schemas/prompts'
import { zRuleEngineConditionSchema, zRuleEngineRuleSchema } from '@liteuni/litekeep-shared/schemas/rules'
import { zGetTagResponseSchema } from '@liteuni/litekeep-shared/schemas/tags'
import { zWebhookSchema } from '@liteuni/litekeep-shared/schemas/webhooks'
import { ensureZodOpenApi } from './hono'

ensureZodOpenApi()

const sampleId = 'ieidlxygmwj87oxz5hxttoc8'
const sampleTimestamp = '2025-01-15T12:00:00.000Z'

const errorSchema = z
  .object({
    code: z.string().describe('A machine-readable error code.'),
    message: z.string().describe('A human-readable error message.'),
    error: z.string().optional().describe('Optional error detail string.'),
  })
  .openapi('Error')

export const unauthorizedResponse = {
  description: 'Unauthorized: the Bearer token is missing, invalid, or expired.',
  content: {
    'text/plain': {
      schema: z.string().openapi({
        example: 'Unauthorized',
      }),
    },
  },
} as const

export const forbiddenAdminResponse = {
  description: 'Forbidden: admin access required.',
  content: {
    'application/json': {
      schema: errorSchema,
    },
  },
} as const

export const successResponse = {
  description: 'Operation completed successfully.',
  content: {
    'application/json': {
      schema: z.object({
        success: z.boolean(),
      }),
    },
  },
} as const

export function errorJsonResponse(description: string) {
  return {
    description,
    content: {
      'application/json': {
        schema: errorSchema,
      },
    },
  } as const
}

export const bookmarkSchema = zBookmarkSchema.openapi('Bookmark')
export const paginatedBookmarksSchema = z
  .object({
    bookmarks: z.array(bookmarkSchema),
    nextCursor: z.string().nullable().describe('Cursor for the next page, or null if no more results.'),
  })
  .openapi('PaginatedBookmarks')

export const listSchema = zBookmarkListSchema.openapi('List')
export const tagSchema = zGetTagResponseSchema.openapi('Tag')
export const highlightSchema = zHighlightSchema.openapi('Highlight')
const highlightWithBookmarkSchema = zHighlightWithBookmarkSchema.openapi('HighlightWithBookmark')
export const paginatedHighlightsSchema = z
  .object({
    highlights: z.array(highlightWithBookmarkSchema),
    nextCursor: z.string().nullable().describe('Cursor for the next page, or null if no more results.'),
  })
  .openapi('PaginatedHighlights')

export const adminUserSchema = zAdminUserSchema.openapi('AdminUser')

export const adminBookmarkDebugInfoSchema = z
  .object({
    id: z.string(),
    type: z.enum(['link', 'text', 'asset']),
    source: z.enum(['api', 'web', 'extension', 'cli', 'mobile', 'singlefile', 'rss', 'import']).nullable(),
    createdAt: z.date(),
    modifiedAt: z.date().nullable(),
    title: z.string().nullable(),
    summary: z.string().nullable(),
    taggingStatus: z.enum(['pending', 'failure', 'success']).nullable(),
    summarizationStatus: z.enum(['pending', 'failure', 'success']).nullable(),
    embeddingStatus: z.enum(['pending', 'failure', 'success']).nullable(),
    userId: z.string(),
    linkInfo: z
      .object({
        url: z.string(),
        crawlStatus: z.enum(['pending', 'failure', 'success']),
        crawlStatusCode: z.number().nullable(),
        crawledAt: z.date().nullable(),
        hasHtmlContent: z.boolean(),
        hasContentAsset: z.boolean(),
        htmlContentPreview: z.string().nullable(),
      })
      .nullable(),
    textInfo: z
      .object({
        hasText: z.boolean(),
        sourceUrl: z.string().nullable(),
      })
      .nullable(),
    assetInfo: z
      .object({
        assetType: z.enum(['image', 'pdf']),
        hasContent: z.boolean(),
        fileName: z.string().nullable(),
      })
      .nullable(),
    tags: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        attachedBy: z.enum(['ai', 'human']),
      }),
    ),
    assets: z.array(
      z.object({
        id: z.string(),
        assetType: z.string(),
        size: z.number(),
        url: z.string().nullable(),
      }),
    ),
  })
  .openapi('AdminBookmarkDebugInfo')

export const feedSchema = zFeedSchema
  .extend({
    lastFetchedAt: z.date().nullable().openapi({
      description: 'ISO 8601 timestamp of the last fetch attempt, or null if never fetched.',
      example: sampleTimestamp,
    }),
    lastSuccessfulFetchAt: z.date().nullable().openapi({
      description:
        'ISO 8601 timestamp of the last successful fetch, or null if the feed has never been fetched successfully.',
      example: sampleTimestamp,
    }),
  })
  .openapi('Feed')

export const apiKeySummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    createdAt: z.date().openapi({ example: sampleTimestamp }),
    keyId: z.string(),
    keyStart: z.string(),
    scopes: z.array(zApiKeyScopeSchema),
  })
  .openapi('ApiKeySummary')

export const createdApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    key: z.string(),
    keyId: z.string(),
    keyStart: z.string(),
    createdAt: z.date().openapi({ example: sampleTimestamp }),
    scopes: z.array(zApiKeyScopeSchema),
  })
  .openapi('CreatedApiKey')

export const ruleEngineRuleSchema = zRuleEngineRuleSchema.openapi('RuleEngineRule')
export const promptSchema = zPromptSchema.openapi('Prompt')
export const webhookSchema = zWebhookSchema.openapi('Webhook')
export const importSessionWithStatsSchema = zImportSessionWithStatsSchema.openapi('ImportSessionWithStats')
export const importStagingBookmarkSchema = z
  .object({
    id: z.string(),
    importSessionId: z.string(),
    type: z.enum(['link', 'text', 'asset']),
    url: z.string().nullable(),
    title: z.string().nullable(),
    content: z.string().nullable(),
    note: z.string().nullable(),
    tags: z.array(z.string()).nullable(),
    listIds: z.array(z.string()).nullable(),
    sourceAddedAt: z.date().nullable(),
    archived: z.boolean().nullable(),
    status: zImportSessionBookmarkStatusSchema,
    processingStartedAt: z.date().nullable(),
    result: z.enum(['accepted', 'rejected', 'skipped_duplicate']).nullable(),
    resultReason: z.string().nullable(),
    resultBookmarkId: z.string().nullable(),
    createdAt: z.date(),
    completedAt: z.date().nullable(),
  })
  .openapi('ImportStagingBookmark')

export const inviteSummarySchema = z
  .object({
    id: z.string(),
    email: z.string(),
    createdAt: z.date().openapi({ example: sampleTimestamp }),
    invitedBy: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
    }),
  })
  .openapi('Invite')

export const multipartUploadSchema = z
  .object({
    file: z.instanceof(File).optional().openapi({
      description: 'File to be uploaded',
      type: 'string',
      format: 'binary',
    }),
    image: z.instanceof(File).optional().openapi({
      description: 'Image file alias',
      type: 'string',
      format: 'binary',
    }),
  })
  .refine(data => data.file !== undefined || data.image !== undefined, 'File or image is required')

function pathParam(paramName: string, description: string, example?: string) {
  return z.string().openapi({
    param: { name: paramName, in: 'path' },
    description,
    ...(example !== undefined ? { example } : {}),
  })
}

export const pathParams = {
  bookmarkId: pathParam('bookmarkId', 'The unique identifier of the bookmark.', sampleId),
  listId: pathParam('listId', 'The unique identifier of the list.', sampleId),
  invitationId: pathParam('invitationId', 'The unique identifier of the list invitation.'),
  collaboratorUserId: pathParam('userId', 'The unique identifier of the collaborator user.'),
  tagId: pathParam('tagId', 'The unique identifier of the tag.', sampleId),
  highlightId: pathParam('highlightId', 'The unique identifier of the highlight.', sampleId),
  assetId: pathParam('assetId', 'The unique identifier of the asset.', sampleId),
  userId: pathParam('userId', 'The unique identifier of the user.', sampleId),
  backupId: pathParam('backupId', 'The unique identifier of the backup.', sampleId),
  feedId: pathParam('feedId', 'The unique identifier of the feed.', sampleId),
  apiKeyId: pathParam('id', 'The unique identifier of the API key.', sampleId),
  ruleId: pathParam('ruleId', 'The unique identifier of the rule.', sampleId),
  promptId: pathParam('promptId', 'The unique identifier of the prompt.', sampleId),
  webhookId: pathParam('webhookId', 'The unique identifier of the webhook.', sampleId),
  importSessionId: pathParam('id', 'The unique identifier of the import session.', sampleId),
  inviteId: pathParam('inviteId', 'The unique identifier of the invite.', sampleId),
  inviteToken: pathParam('token', 'The invite token string.'),
}

const parameterRegistrations = [
  ['BookmarkId', pathParams.bookmarkId],
  ['ListId', pathParams.listId],
  ['InvitationId', pathParams.invitationId],
  ['CollaboratorUserId', pathParams.collaboratorUserId],
  ['TagId', pathParams.tagId],
  ['HighlightId', pathParams.highlightId],
  ['AssetId', pathParams.assetId],
  ['UserId', pathParams.userId],
  ['BackupId', pathParams.backupId],
  ['FeedId', pathParams.feedId],
  ['ApiKeyId', pathParams.apiKeyId],
  ['RuleId', pathParams.ruleId],
  ['PromptId', pathParams.promptId],
  ['WebhookId', pathParams.webhookId],
  ['ImportSessionId', pathParams.importSessionId],
  ['InviteId', pathParams.inviteId],
  ['InviteToken', pathParams.inviteToken],
] as const

/** Registers shared parameter components and recursive schemas on the OpenAPI registry */
export function registerOpenApiComponents(registry: OpenAPIHono['openAPIRegistry']) {
  registry.register('RuleEngineCondition', zRuleEngineConditionSchema)
  for (const [refId, schema] of parameterRegistrations) {
    registry.registerParameter(refId, schema)
  }
}
