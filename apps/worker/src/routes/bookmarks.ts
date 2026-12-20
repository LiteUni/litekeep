import type { Context } from 'hono'
import { createRoute, z } from '@hono/zod-openapi'
import {
  ASSET_TYPES,
  assetsService,
  bookmarksService,
  highlightsService,
  listsService,
  zBulkDeleteBookmarksSchema,
  zBulkUpdateBookmarksSchema,
  zPreserveOfflineCopySchema,
  zRecrawlBookmarkSchema,
  zSinglefileIfExistsSchema,
  zUpdateReadingProgressSchema,
} from '@liteuni/litekeep-core'
import {
  BookmarkTypes,
  DEFAULT_READABLE_CONTENT_MAX_CHARS,
  MAX_READABLE_CONTENT_MAX_CHARS,
} from '@liteuni/litekeep-shared/constants'
import {
  zAssetSchema,
  zBookmarkReadableContentFormatSchema,
  zBookmarkSourceSchema,
  zManipulatedTagSchema,
  zNewBookmarkRequestSchema,
  zSortOrder,
  zUpdateBookmarksRequestSchema,
} from '@liteuni/litekeep-shared/schemas/bookmarks'
import { apiKeyScopeMiddleware } from '../middlewares/api-key-scopes'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp, registerOptionalJsonRoute } from '../openapi/hono'
import {
  bookmarkSchema,
  errorJsonResponse,
  highlightSchema,
  listSchema,
  paginatedBookmarksSchema,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'
import { conditionalEtagMiddleware } from '../utils/http-cache'
import { adaptPagination, zPagination } from '../utils/pagination'
import { zGetBookmarkQuery, zGetBookmarkSearchQuery, zIncludeContentQuery, zStringBool } from '../utils/query-params'
import { chunkReadableContent, decodeReadableContentCursor } from '../utils/readable-content'
import { uploadAsset, uploadBodyLimit } from '../utils/upload'

const bookmarkWriteResponseSchema = bookmarkSchema.extend({
  alreadyExists: z.boolean().optional().describe('Whether a matching link bookmark already existed.'),
})

const bookmarkReadableContentSchema = z
  .object({
    bookmarkId: z.string(),
    bookmarkType: z.enum([BookmarkTypes.LINK, BookmarkTypes.TEXT, BookmarkTypes.ASSET]),
    format: zBookmarkReadableContentFormatSchema,
    content: z.string(),
    contentVersion: z.string(),
    range: z.object({
      start: z.number().int(),
      end: z.number().int(),
      total: z.number().int(),
    }),
    nextCursor: z.string().nullable(),
    truncated: z.boolean(),
  })
  .openapi('BookmarkReadableContent')

const zRecrawlBody = zRecrawlBookmarkSchema.omit({ bookmarkId: true })

function invalidCursorResponse(c: Context, message: string) {
  return c.json({ code: 'INVALID_CURSOR', error: message, message }, 400)
}

const listBookmarksRoute = createRoute({
  operationId: 'listBookmarks',
  method: 'get',
  path: '/',
  description:
    'Retrieve a paginated list of all bookmarks for the authenticated user. ' +
    'Supports filtering by archived/favourited status, list, tag, or RSS feed, and sorting by date.',
  summary: 'Get all bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    query: z
      .object({
        favourited: zStringBool.optional().describe('Filter by favourited status.'),
        archived: zStringBool.optional().describe('Filter by archived status.'),
        tagId: z.string().optional().describe('Filter bookmarks that have this tag ID.'),
        listId: z.string().optional().describe('Filter bookmarks belonging to this list ID.'),
        rssFeedId: z.string().optional().describe('Filter bookmarks imported from this RSS feed ID.'),
        useCursorV2: zStringBool.optional(),
        sortOrder: zSortOrder
          .exclude([zSortOrder.enum.relevance])
          .optional()
          .default(zSortOrder.enum.desc)
          .describe("Sort order by creation date. Defaults to 'desc'."),
      })
      .extend(zPagination.shape)
      .extend(zGetBookmarkQuery.omit({ sortOrder: true }).shape),
  },
  responses: {
    200: {
      description: 'A paginated list of bookmarks.',
      content: {
        'application/json': {
          schema: paginatedBookmarksSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createBookmarkRoute = createRoute({
  operationId: 'createBookmark',
  method: 'post',
  path: '/',
  description:
    'Create a new bookmark. The bookmark type (link, text, or asset) is determined by the `type` field in the request body. ' +
    'For link bookmarks, if the URL already exists, the existing bookmark is returned with a 200 status.',
  summary: 'Create a new bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      description: 'The bookmark to create.',
      required: true,
      content: {
        'application/json': {
          schema: zNewBookmarkRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'A bookmark with this URL already exists. The existing bookmark is returned.',
      content: {
        'application/json': {
          schema: bookmarkWriteResponseSchema,
        },
      },
    },
    201: {
      description: 'The bookmark was created successfully.',
      content: {
        'application/json': {
          schema: bookmarkWriteResponseSchema,
        },
      },
    },
    400: errorJsonResponse('Bad request: invalid input data.'),
    401: unauthorizedResponse,
  },
})

const uploadBookmarkAssetRoute = createRoute({
  operationId: 'uploadBookmarkAsset',
  method: 'post',
  path: '/upload',
  description: 'Upload an image or PDF and create an asset bookmark in one request.',
  summary: 'Upload file as bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [
    rejectMutationInReadOnlyMode,
    apiKeyScopeMiddleware('assets', 'readwrite'),
    apiKeyScopeMiddleware('bookmarks', 'readwrite'),
    uploadBodyLimit,
  ],
  request: {
    body: {
      description: 'Multipart form containing the file and optional bookmark fields.',
      required: true,
      content: {
        'multipart/form-data': {
          schema: z.object({
            file: z.instanceof(File).openapi({ type: 'string', format: 'binary' }),
            title: z.string().optional(),
            note: z.string().optional(),
            archived: zStringBool.optional(),
            favourited: zStringBool.optional(),
            source: zBookmarkSourceSchema.optional(),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created asset bookmark.',
      content: {
        'application/json': {
          schema: bookmarkSchema,
        },
      },
    },
    400: errorJsonResponse('Bad request: invalid file or metadata.'),
    401: unauthorizedResponse,
  },
})

const importSinglefileBookmarkRoute = createRoute({
  operationId: 'importSinglefileBookmark',
  method: 'post',
  path: '/singlefile',
  description: 'Upload a SingleFile HTML archive and create or update a link bookmark for its URL.',
  summary: 'Import a SingleFile archive',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [
    rejectMutationInReadOnlyMode,
    apiKeyScopeMiddleware('assets', 'readwrite'),
    apiKeyScopeMiddleware('bookmarks', 'readwrite'),
    uploadBodyLimit,
  ],
  request: {
    query: z.object({
      ifexists: zSinglefileIfExistsSchema.optional().default('skip'),
    }),
    body: {
      description: 'The SingleFile HTML archive and original page URL.',
      required: true,
      content: {
        'multipart/form-data': {
          schema: z.object({
            url: z.string(),
            file: z.instanceof(File).openapi({ type: 'string', format: 'binary' }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'An existing bookmark matched the URL and was handled per `ifexists`.',
      content: {
        'application/json': {
          schema: bookmarkWriteResponseSchema,
        },
      },
    },
    201: {
      description: 'The SingleFile bookmark was created successfully.',
      content: {
        'application/json': {
          schema: bookmarkWriteResponseSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const searchBookmarksRoute = createRoute({
  operationId: 'searchBookmarks',
  method: 'get',
  path: '/search',
  description:
    'Search across all bookmarks using full-text, semantic, or hybrid ranking. Full-text search covers bookmark titles, content, descriptions, and notes. ' +
    'Results default to full-text relevance sorting; semantic and hybrid modes support relevance sorting only.',
  summary: 'Search bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    query: z
      .object({
        q: z.string().describe('The search query string.'),
        limit: z.coerce.number().int().min(1).optional().describe('Maximum number of items to return per page.'),
        cursor: z
          .string()
          .optional()
          .transform(val =>
            val !== undefined && val.length > 0 ? { ver: 1 as const, offset: Number.parseInt(val, 10) } : undefined,
          )
          .openapi({ type: 'string', description: 'Cursor from a previous response to fetch the next page.' }),
      })
      .extend(zGetBookmarkSearchQuery.shape),
  },
  responses: {
    200: {
      description: 'A paginated list of bookmarks matching the search query.',
      content: {
        'application/json': {
          schema: paginatedBookmarksSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const checkBookmarkUrlRoute = createRoute({
  operationId: 'checkBookmarkUrl',
  method: 'get',
  path: '/check-url',
  description:
    'Check if a URL is already bookmarked. Uses substring matching to find candidates, then normalizes URLs for exact comparison.',
  summary: 'Check if a URL exists in bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    query: z.object({
      url: z.string().describe('The URL to check against existing bookmarks.'),
    }),
  },
  responses: {
    200: {
      description: 'Object indicating whether the URL is bookmarked. `bookmarkId` is `null` if not found.',
      content: {
        'application/json': {
          schema: z.object({
            bookmarkId: z.string().nullable().describe('The ID of the existing bookmark, or null if not bookmarked.'),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getBrokenLinksRoute = createRoute({
  operationId: 'getBrokenLinks',
  method: 'get',
  path: '/broken-links',
  description: 'Retrieve link bookmarks with failed crawls or non-2xx HTTP status codes.',
  summary: 'Get broken link bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'A list of broken link bookmarks.',
      content: {
        'application/json': {
          schema: z.object({
            bookmarks: z.array(
              z.object({
                id: z.string(),
                url: z.string(),
                title: z.string().nullable(),
                isCrawling: z.boolean(),
                statusCode: z.number().nullable(),
                isCrawlingFailure: z.boolean(),
                crawledAt: z.date().nullable(),
                createdAt: z.date().nullable(),
              }),
            ),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const exportBookmarksRoute = createRoute({
  operationId: 'exportBookmarks',
  method: 'get',
  path: '/export',
  description: 'Export all user bookmarks as JSON or Netscape HTML.',
  summary: 'Export bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    query: z.object({
      format: z.enum(['json', 'netscape']).optional().default('json'),
    }),
  },
  responses: {
    200: { description: 'Exported bookmarks file attachment.' },
    401: unauthorizedResponse,
  },
})

const bulkUpdateBookmarksRoute = createRoute({
  operationId: 'bulkUpdateBookmarks',
  method: 'patch',
  path: '/bulk',
  description: 'Archive, unarchive, favourite, or unfavourite multiple bookmarks at once.',
  summary: 'Bulk update bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zBulkUpdateBookmarksSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Bookmarks updated.',
      content: {
        'application/json': {
          schema: z.object({
            updatedCount: z.number(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const bulkDeleteBookmarksRoute = createRoute({
  operationId: 'bulkDeleteBookmarks',
  method: 'delete',
  path: '/bulk',
  description: 'Permanently delete multiple bookmarks at once.',
  summary: 'Bulk delete bookmarks',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zBulkDeleteBookmarksSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Bookmarks deleted.',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getBookmarkReadableContentRoute = createRoute({
  operationId: 'getBookmarkReadableContent',
  method: 'get',
  path: '/{bookmarkId}/content',
  description:
    'Retrieve a bounded chunk of an agent-readable bookmark representation. ' +
    'Link content is rendered from extracted HTML; text and media bookmarks use their stored or extracted text. ' +
    'Continue reading by passing the opaque `nextCursor` from the previous response.',
  summary: 'Get readable bookmark content',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    query: z.object({
      format: zBookmarkReadableContentFormatSchema
        .optional()
        .describe(
          'The readable representation. If omitted with a cursor, the cursor format is used; otherwise defaults to markdown.',
        ),
      maxChars: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_READABLE_CONTENT_MAX_CHARS)
        .optional()
        .default(DEFAULT_READABLE_CONTENT_MAX_CHARS)
        .describe('Maximum number of Unicode characters to return.'),
      cursor: z
        .string()
        .optional()
        .describe('Opaque continuation cursor returned as `nextCursor` by a previous response.'),
    }),
  },
  responses: {
    200: {
      description: 'A bounded chunk of readable bookmark content.',
      content: {
        'application/json': {
          schema: bookmarkReadableContentSchema,
        },
      },
    },
    400: errorJsonResponse('Bad request: invalid cursor.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
    409: errorJsonResponse('The bookmark content changed after the supplied cursor was issued.'),
  },
})

const getBookmarkRoute = createRoute({
  operationId: 'getBookmark',
  method: 'get',
  path: '/{bookmarkId}',
  description: 'Retrieve a single bookmark by its ID, including its tags, content, and assets.',
  summary: 'Get a single bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    query: zIncludeContentQuery,
  },
  responses: {
    200: {
      description: 'The requested bookmark.',
      content: {
        'application/json': {
          schema: bookmarkSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const updateBookmarkRoute = createRoute({
  operationId: 'updateBookmark',
  method: 'patch',
  path: '/{bookmarkId}',
  description:
    'Partially update a bookmark. Only the fields provided in the request body will be updated. ' +
    'Supports updating common fields (title, note, archived, favourited) as well as type-specific fields.',
  summary: 'Update a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      description: 'The fields to update.',
      required: true,
      content: {
        'application/json': {
          schema: zUpdateBookmarksRequestSchema.omit({ bookmarkId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated bookmark.',
      content: {
        'application/json': {
          schema: bookmarkSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const deleteBookmarkRoute = createRoute({
  operationId: 'deleteBookmark',
  method: 'delete',
  path: '/{bookmarkId}',
  description: 'Permanently delete a bookmark and all its associated data (tags, highlights, assets).',
  summary: 'Delete a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    204: { description: 'No content: the bookmark was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const summarizeBookmarkRoute = createRoute({
  operationId: 'summarizeBookmark',
  method: 'post',
  path: '/{bookmarkId}/summarize',
  description: 'Generate and persist an AI summary for a bookmark.',
  summary: 'Summarize a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'The generated summary.',
      content: {
        'application/json': {
          schema: z.object({
            bookmarkId: z.string(),
            summary: z.string(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const recrawlBookmarkRoute = createRoute({
  operationId: 'recrawlBookmark',
  method: 'post',
  path: '/{bookmarkId}/recrawl',
  description: 'Enqueue a recrawl job for a link bookmark.',
  summary: 'Recrawl a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      required: false,
      content: {
        'application/json': {
          schema: zRecrawlBody,
        },
      },
    },
  },
  responses: {
    204: { description: 'No content: recrawl queued.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const preserveBookmarkOfflineCopyRoute = createRoute({
  operationId: 'preserveBookmarkOfflineCopy',
  method: 'post',
  path: '/{bookmarkId}/preserve-offline-copy',
  description: 'Preserve a full-page archive or PDF offline copy for a link bookmark without recrawling.',
  summary: 'Preserve offline copy',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zPreserveOfflineCopySchema.omit({ bookmarkId: true }),
        },
      },
    },
  },
  responses: {
    204: { description: 'No content: offline copy preservation queued.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const preserveBookmarkVideoRoute = createRoute({
  operationId: 'preserveBookmarkVideo',
  method: 'post',
  path: '/{bookmarkId}/preserve-video',
  description: 'Queue video preservation for a link bookmark.',
  summary: 'Preserve bookmark video',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    204: { description: 'No content: video preservation queued.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const getBookmarkReadingProgressRoute = createRoute({
  operationId: 'getBookmarkReadingProgress',
  method: 'get',
  path: '/{bookmarkId}/reading-progress',
  description: 'Retrieve saved reading progress for a bookmark.',
  summary: 'Get reading progress',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'Reading progress for the bookmark.',
      content: {
        'application/json': {
          schema: z.object({
            readingProgressOffset: z.number().nullable(),
            readingProgressAnchor: z.string().nullable(),
            readingProgressPercent: z.number().nullable(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const updateBookmarkReadingProgressRoute = createRoute({
  operationId: 'updateBookmarkReadingProgress',
  method: 'put',
  path: '/{bookmarkId}/reading-progress',
  description: 'Save reading progress for a bookmark.',
  summary: 'Update reading progress',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateReadingProgressSchema.omit({ bookmarkId: true }),
        },
      },
    },
  },
  responses: {
    204: { description: 'No content: reading progress updated.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const getBookmarkListsRoute = createRoute({
  operationId: 'getBookmarkLists',
  method: 'get',
  path: '/{bookmarkId}/lists',
  description: 'Retrieve all lists that contain the specified bookmark.',
  summary: 'Get lists of a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'The lists that contain this bookmark.',
      content: {
        'application/json': {
          schema: z.object({ lists: z.array(listSchema) }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const getBookmarkHighlightsRoute = createRoute({
  operationId: 'getBookmarkHighlights',
  method: 'get',
  path: '/{bookmarkId}/highlights',
  description: 'Retrieve all text highlights within the specified bookmark.',
  summary: 'Get highlights of a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'The highlights within this bookmark.',
      content: {
        'application/json': {
          schema: z.object({ highlights: z.array(highlightSchema) }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const getBookmarkAssetsRoute = createRoute({
  operationId: 'getBookmarkAssets',
  method: 'get',
  path: '/{bookmarkId}/assets',
  description: 'Retrieve all assets attached to a bookmark.',
  summary: 'Get assets of a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
  },
  responses: {
    200: {
      description: 'Assets attached to the bookmark.',
      content: {
        'application/json': {
          schema: z.object({ assets: z.array(zAssetSchema) }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const attachAssetToBookmarkRoute = createRoute({
  operationId: 'attachAssetToBookmark',
  method: 'post',
  path: '/{bookmarkId}/assets',
  description:
    'Attach a previously uploaded asset to a bookmark. The asset must be uploaded first via the POST /assets endpoint.',
  summary: 'Attach asset to a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      description: 'The asset ID and type to attach.',
      required: true,
      content: {
        'application/json': {
          schema: zAssetSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The asset was attached successfully.',
      content: {
        'application/json': {
          schema: zAssetSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const replaceAssetOnBookmarkRoute = createRoute({
  operationId: 'replaceAssetOnBookmark',
  method: 'put',
  path: '/{bookmarkId}/assets/{assetId}',
  description: 'Replace an existing asset on a bookmark with a different previously uploaded asset.',
  summary: 'Replace asset on a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      bookmarkId: pathParams.bookmarkId,
      assetId: pathParams.assetId,
    }),
    body: {
      description: 'The ID of the new asset to replace the existing one.',
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            assetId: z.string().describe('The ID of the new asset to use as a replacement.'),
          }),
        },
      },
    },
  },
  responses: {
    204: { description: 'No content: asset was replaced successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark or asset not found.'),
  },
})

const detachAssetFromBookmarkRoute = createRoute({
  operationId: 'detachAssetFromBookmark',
  method: 'delete',
  path: '/{bookmarkId}/assets/{assetId}',
  description: 'Detach an asset from a bookmark.',
  summary: 'Detach asset from a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      bookmarkId: pathParams.bookmarkId,
      assetId: pathParams.assetId,
    }),
  },
  responses: {
    204: { description: 'No content: asset was detached successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark or asset not found.'),
  },
})

const attachTagsToBookmarkRoute = createRoute({
  operationId: 'attachTagsToBookmark',
  method: 'post',
  path: '/{bookmarkId}/tags',
  description:
    'Attach one or more tags to a bookmark. Tags can be identified by ID or name. ' +
    "If a tag name is provided and the tag doesn't exist, it will be created automatically.",
  summary: 'Attach tags to a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      description: 'The tags to attach. Each tag must have either a `tagId` or a `tagName`.',
      required: true,
      content: {
        'application/json': {
          schema: z.object({ tags: z.array(zManipulatedTagSchema) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The IDs of the tags that were attached.',
      content: {
        'application/json': {
          schema: z.object({ attached: z.array(z.string()) }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const detachTagsFromBookmarkRoute = createRoute({
  operationId: 'detachTagsFromBookmark',
  method: 'delete',
  path: '/{bookmarkId}/tags',
  description: 'Detach one or more tags from a bookmark. Tags can be identified by ID or name.',
  summary: 'Detach tags from a bookmark',
  tags: ['Bookmarks'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ bookmarkId: pathParams.bookmarkId }),
    body: {
      description: 'The tags to detach. Each tag must have either a `tagId` or a `tagName`.',
      required: true,
      content: {
        'application/json': {
          schema: z.object({ tags: z.array(zManipulatedTagSchema) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The IDs of the tags that were detached.',
      content: {
        'application/json': {
          schema: z.object({ detached: z.array(z.string()) }),
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Bookmark not found.'),
  },
})

const bookmarksSubApp = createAuthedOpenApiSubApp()
bookmarksSubApp.use('/:bookmarkId/content', conditionalEtagMiddleware({ cacheControl: 'private, no-cache' }))

export const bookmarksRoute = bookmarksSubApp
  .openapi(listBookmarksRoute, async c => {
    const searchParams = c.req.valid('query')
    const result = await bookmarksService.getBookmarks(c.var.ctx, searchParams)
    return c.json(adaptPagination(result), 200)
  })
  .openapi(createBookmarkRoute, async c => {
    const body = c.req.valid('json')
    const bookmark = await bookmarksService.createBookmark(c.var.ctx, {
      ...body,
      source: body.source ?? 'api',
    })
    return c.json(bookmark, bookmark.alreadyExists ? 200 : 201)
  })
  .openapi(uploadBookmarkAssetRoute, async c => {
    const form = c.req.valid('form')
    const uploaded = await uploadAsset(c.var.ctx, { file: form.file })

    const assetType = uploaded.contentType === ASSET_TYPES.APPLICATION_PDF ? 'pdf' : 'image'
    try {
      const bookmark = await bookmarksService.createBookmark(c.var.ctx, {
        type: BookmarkTypes.ASSET,
        assetType,
        assetId: uploaded.assetId,
        fileName: uploaded.fileName,
        title: form.title !== undefined && form.title.length > 0 ? form.title : undefined,
        note: form.note !== undefined && form.note.length > 0 ? form.note : undefined,
        archived: form.archived,
        favourited: form.favourited,
        source: form.source ?? 'web',
      })
      return c.json(bookmark, 201)
    } catch (error) {
      await assetsService.deleteUnattachedAsset(c.var.ctx, { assetId: uploaded.assetId }).catch(() => ({}))
      throw error
    }
  })
  .openapi(importSinglefileBookmarkRoute, async c => {
    const form = c.req.valid('form')
    const { ifexists } = c.req.valid('query')
    const uploaded = await uploadAsset(c.var.ctx, { file: form.file })

    try {
      const bookmark = await bookmarksService.createSinglefileBookmark(c.var.ctx, {
        url: form.url,
        assetId: uploaded.assetId,
        ifexists,
      })
      return c.json(bookmark, bookmark.alreadyExists ? 200 : 201)
    } catch (error) {
      await assetsService.deleteUnattachedAsset(c.var.ctx, { assetId: uploaded.assetId }).catch(() => ({}))
      throw error
    }
  })
  .openapi(searchBookmarksRoute, async c => {
    const searchParams = c.req.valid('query')
    const result = await bookmarksService.searchBookmarks(c.var.ctx, {
      text: searchParams.q,
      cursor: searchParams.cursor,
      limit: searchParams.limit,
      sortOrder: searchParams.sortOrder,
      searchMode: searchParams.searchMode,
      includeContent: searchParams.includeContent,
    })
    return c.json(
      {
        bookmarks: result.bookmarks,
        nextCursor: result.nextCursor ? `${result.nextCursor.offset}` : null,
      },
      200,
    )
  })
  .openapi(checkBookmarkUrlRoute, async c => {
    const { url } = c.req.valid('query')
    const result = await bookmarksService.checkUrl(c.var.ctx, { url })
    return c.json(result, 200)
  })
  .openapi(getBrokenLinksRoute, async c => {
    const result = await bookmarksService.getBrokenLinks(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(exportBookmarksRoute, async c => {
    const { format } = c.req.valid('query')
    const data = await bookmarksService.getExportData(c.var.ctx)
    const timestamp = new Date().toISOString()

    if (format === 'netscape') {
      c.header('Content-Type', 'text/html; charset=utf-8')
      c.header('Content-Disposition', `attachment; filename="bookmarks-${timestamp}.html"`)
      return c.body(data.netscape, 200)
    }

    c.header('Content-Type', 'application/json; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="litekeep-export-${timestamp}.json"`)
    return c.body(JSON.stringify(data.json), 200)
  })
  .openapi(bulkUpdateBookmarksRoute, async c => {
    const result = await bookmarksService.bulkUpdate(c.var.ctx, c.req.valid('json'))
    return c.json(result, 200)
  })
  .openapi(bulkDeleteBookmarksRoute, async c => {
    const result = await bookmarksService.bulkDelete(c.var.ctx, c.req.valid('json'))
    return c.json(result, 200)
  })
  .openapi(getBookmarkReadableContentRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const query = c.req.valid('query')
    const cursor = query.cursor !== undefined ? decodeReadableContentCursor(query.cursor) : null

    if (query.cursor !== undefined && cursor === null) {
      return invalidCursorResponse(c, 'The cursor is invalid.')
    }

    const format = query.format ?? cursor?.format ?? 'markdown'
    if (cursor !== null && (cursor.bookmarkId !== bookmarkId || cursor.format !== format)) {
      return invalidCursorResponse(c, 'The cursor does not match this bookmark or format.')
    }

    const readableContent = await bookmarksService.getBookmarkReadableContent(c.var.ctx, {
      bookmarkId,
      format,
    })

    if (cursor !== null && cursor.contentVersion !== readableContent.contentVersion) {
      return c.json(
        {
          code: 'CONTENT_CHANGED',
          error: 'The bookmark content changed after this cursor was issued. Restart from the first page.',
          message: 'The bookmark content changed after this cursor was issued. Restart from the first page.',
        },
        409,
      )
    }

    const chunk = chunkReadableContent({
      bookmarkId,
      content: readableContent.content,
      contentVersion: readableContent.contentVersion,
      format,
      maxChars: query.maxChars,
      start: cursor?.offset,
    })
    if (chunk === null) {
      return invalidCursorResponse(c, 'The cursor points beyond the bookmark content.')
    }

    c.header('ETag', `"${readableContent.contentVersion}"`)
    return c.json(
      {
        ...readableContent,
        ...chunk,
      },
      200,
    )
  })
  .openapi(getBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const { includeContent } = c.req.valid('query')
    const bookmark = await bookmarksService.getBookmark(c.var.ctx, { bookmarkId, includeContent })
    return c.json(bookmark, 200)
  })
  .openapi(updateBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const bookmark = await bookmarksService.updateBookmark(c.var.ctx, {
      bookmarkId,
      ...c.req.valid('json'),
    })
    return c.json(bookmark, 200)
  })
  .openapi(deleteBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    await bookmarksService.deleteBookmark(c.var.ctx, { bookmarkId })
    return c.body(null, 204)
  })
  .openapi(summarizeBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const result = await bookmarksService.summarizeBookmark(c.var.ctx, { bookmarkId })
    return c.json(result, 200)
  })
  .openapi(preserveBookmarkOfflineCopyRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    await bookmarksService.preserveOfflineCopy(c.var.ctx, { bookmarkId, ...c.req.valid('json') })
    return c.body(null, 204)
  })
  .openapi(preserveBookmarkVideoRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    await bookmarksService.preserveVideo(c.var.ctx, { bookmarkId })
    return c.body(null, 204)
  })
  .openapi(getBookmarkReadingProgressRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const progress = await bookmarksService.getReadingProgress(c.var.ctx, { bookmarkId })
    return c.json(progress, 200)
  })
  .openapi(updateBookmarkReadingProgressRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    await bookmarksService.updateReadingProgress(c.var.ctx, { bookmarkId, ...c.req.valid('json') })
    return c.body(null, 204)
  })
  .openapi(getBookmarkListsRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const result = await listsService.getListsOfBookmark(c.var.ctx, { bookmarkId })
    return c.json(result, 200)
  })
  .openapi(getBookmarkHighlightsRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const result = await highlightsService.getForBookmark(c.var.ctx, { bookmarkId })
    return c.json(result, 200)
  })
  .openapi(getBookmarkAssetsRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const bookmark = await bookmarksService.getBookmark(c.var.ctx, { bookmarkId, includeContent: false })
    return c.json({ assets: bookmark.assets }, 200)
  })
  .openapi(attachAssetToBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const attached = await assetsService.attachAsset(c.var.ctx, {
      bookmarkId,
      asset: c.req.valid('json'),
    })
    return c.json(attached, 201)
  })
  .openapi(replaceAssetOnBookmarkRoute, async c => {
    const { bookmarkId, assetId } = c.req.valid('param')
    await assetsService.replaceAsset(c.var.ctx, {
      bookmarkId,
      oldAssetId: assetId,
      newAssetId: c.req.valid('json').assetId,
    })
    return c.body(null, 204)
  })
  .openapi(detachAssetFromBookmarkRoute, async c => {
    const { bookmarkId, assetId } = c.req.valid('param')
    await assetsService.detachAsset(c.var.ctx, { bookmarkId, assetId })
    return c.body(null, 204)
  })
  .openapi(attachTagsToBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const result = await bookmarksService.updateTags(c.var.ctx, {
      bookmarkId,
      attach: c.req.valid('json').tags,
      detach: [],
    })
    return c.json({ attached: result.attached }, 200)
  })
  .openapi(detachTagsFromBookmarkRoute, async c => {
    const { bookmarkId } = c.req.valid('param')
    const result = await bookmarksService.updateTags(c.var.ctx, {
      bookmarkId,
      detach: c.req.valid('json').tags,
      attach: [],
    })
    return c.json({ detached: result.detached }, 200)
  })

registerOptionalJsonRoute(bookmarksRoute, recrawlBookmarkRoute, zRecrawlBody, async (c, body) => {
  const bookmarkId = c.req.param('bookmarkId')!
  await bookmarksService.recrawlBookmark(c.var.ctx, { bookmarkId, ...body })
  return c.body(null, 204)
})
