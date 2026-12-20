import { createRoute, z } from '@hono/zod-openapi'
import { Asset, assetsService } from '@liteuni/litekeep-core'
import { zAssetTypesSchema } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { apiKeyScopeMiddleware } from '../middlewares/api-key-scopes'
import { createRateLimitMiddleware } from '../middlewares/rate-limit'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, multipartUploadSchema, pathParams, unauthorizedResponse } from '../openapi/schemas'
import { getAssetDownloadUrl, serveAsset } from '../utils/assets'
import { uploadAsset, uploadBodyLimit } from '../utils/upload'

const assetListItemSchema = z.object({
  id: z.string(),
  assetType: zAssetTypesSchema,
  size: z.number(),
  contentType: z.string().nullable(),
  fileName: z.string().nullable(),
  bookmarkId: z.string().nullable(),
  bookmarkTitle: z.string().nullable(),
  bookmarkUrl: z.string().nullable(),
})

const uploadedAssetSchema = z
  .object({
    assetId: z.string().describe('The unique identifier assigned to the uploaded asset.'),
    contentType: z.string().describe('The MIME type of the uploaded file.'),
    size: z.number().describe('The size of the uploaded file in bytes.'),
    fileName: z.string().describe('The original file name of the uploaded file.'),
  })
  .openapi('UploadedAsset')

const signedAssetUrlSchema = z
  .object({
    assetId: z.string().describe('The unique identifier of the asset.'),
    signedUrl: z.string().url().describe('The temporary URL for downloading the asset.'),
    expiresAt: z.string().datetime().describe('When the signed URL expires, in ISO 8601 format.'),
  })
  .openapi('SignedAssetUrl')

const listAssetsRoute = createRoute({
  operationId: 'listAssets',
  method: 'get',
  path: '/',
  description: 'Retrieve a paginated list of assets uploaded by the authenticated user.',
  summary: 'List all assets',
  tags: ['Assets'],
  security: bearerSecurity,
  middleware: [apiKeyScopeMiddleware('assets', 'read')],
  request: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
      cursor: z
        .union([z.string(), z.number().int().min(1)])
        .transform(val => Number(val))
        .refine(val => Number.isInteger(val) && val >= 1, 'Cursor must be a positive integer')
        .optional(),
      sortBy: z.enum(['size', 'newest']).optional().default('size'),
    }),
  },
  responses: {
    200: {
      description: 'A paginated list of assets.',
      content: {
        'application/json': {
          schema: z.object({
            assets: z.array(assetListItemSchema),
            nextCursor: z.string().nullable(),
            totalCount: z.number(),
            totalSize: z.number(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const uploadAssetRoute = createRoute({
  operationId: 'uploadAsset',
  method: 'post',
  path: '/',
  description:
    'Upload a binary file as a new asset. The uploaded asset can then be attached to a bookmark via the POST /bookmarks/{bookmarkId}/assets endpoint.',
  summary: 'Upload a new asset',
  tags: ['Assets'],
  security: bearerSecurity,
  middleware: [
    rejectMutationInReadOnlyMode,
    apiKeyScopeMiddleware('assets', 'readwrite'),
    createRateLimitMiddleware({
      name: 'assets.upload',
      windowMs: 60 * 1000,
      maxRequests: 30,
    }),
    uploadBodyLimit,
  ],
  request: {
    body: {
      description: 'The file to upload as multipart/form-data.',
      required: true,
      content: {
        'multipart/form-data': {
          schema: multipartUploadSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The asset was uploaded successfully. Returns metadata about the uploaded asset.',
      content: {
        'application/json': {
          schema: uploadedAssetSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getAssetSignedUrlRoute = createRoute({
  operationId: 'getAssetSignedUrl',
  method: 'get',
  path: '/{assetId}/signed-url',
  description: 'Generate a temporary signed URL that can be used to download an asset without sending an API key.',
  summary: 'Get a signed asset URL',
  tags: ['Assets'],
  security: bearerSecurity,
  middleware: [apiKeyScopeMiddleware('assets', 'read')],
  request: {
    params: z.object({ assetId: pathParams.assetId }),
    query: z.object({
      expiresInMs: z.coerce
        .number()
        .int()
        .positive()
        .max(24 * 60 * 60 * 1000)
        .optional()
        .describe('Optional expiration duration in milliseconds (up to 24 hours).'),
    }),
  },
  responses: {
    200: {
      description: 'A temporary signed URL for downloading the asset and its expiration time.',
      content: {
        'application/json': {
          schema: signedAssetUrlSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getAssetRoute = createRoute({
  operationId: 'getAsset',
  method: 'get',
  path: '/{assetId}',
  description:
    "Download an asset's binary content. The response Content-Type header is set based on the asset's MIME type.",
  summary: 'Get a single asset',
  tags: ['Assets'],
  security: bearerSecurity,
  middleware: [apiKeyScopeMiddleware('assets', 'read')],
  request: {
    params: z.object({ assetId: pathParams.assetId }),
    query: z.object({
      download: z.string().optional().describe('Set to 1 or true to force Content-Disposition attachment download.'),
    }),
  },
  responses: {
    200: {
      description:
        "The asset's binary content. The Content-Type header reflects the asset's MIME type (e.g., image/png, application/pdf).",
    },
    307: {
      description:
        'Temporary redirect to a presigned S3 URL when direct downloads are enabled. Follow it without forwarding LiteKeep credentials.',
    },
    401: unauthorizedResponse,
  },
})

const deleteAssetRoute = createRoute({
  operationId: 'deleteAsset',
  method: 'delete',
  path: '/{assetId}',
  description: 'Permanently delete an unattached asset owned by the authenticated user.',
  summary: 'Delete an asset',
  tags: ['Assets'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode, apiKeyScopeMiddleware('assets', 'readwrite')],
  request: {
    params: z.object({ assetId: pathParams.assetId }),
  },
  responses: {
    204: { description: 'No content: the asset was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Asset not found.'),
  },
})

export const assetsRoute = createAuthedOpenApiSubApp()
  .openapi(listAssetsRoute, async c => {
    const query = c.req.valid('query')
    const result = await assetsService.list(c.var.ctx, {
      limit: query.limit,
      cursor: query.cursor ?? null,
      sortBy: query.sortBy,
    })
    return c.json(
      {
        ...result,
        nextCursor: result.nextCursor !== null ? String(result.nextCursor) : null,
      },
      200,
    )
  })
  .openapi(uploadAssetRoute, async c => {
    const body = c.req.valid('form')
    const uploaded = await uploadAsset(c.var.ctx.user, c.var.ctx.db, body)
    return c.json(uploaded, 201)
  })
  .openapi(getAssetSignedUrlRoute, async c => {
    const { assetId } = c.req.valid('param')
    const { expiresInMs } = c.req.valid('query')
    if (expiresInMs !== undefined) {
      const result = await assetsService.getAssetSignedUrl(c.var.ctx, { assetId, expiresInMs })
      return c.json(
        {
          ...result,
          expiresAt: result.expiresAt.toISOString(),
        },
        200,
      )
    }

    const asset = await Asset.fromId(c.var.ctx, assetId)
    const { url, expiresAt } = await getAssetDownloadUrl(asset.asset)
    return c.json(
      {
        assetId,
        signedUrl: url ?? Asset.getPublicSignedAssetUrl(assetId, asset.asset.userId, expiresAt),
        expiresAt: new Date(expiresAt).toISOString(),
      },
      200,
    )
  })
  .openapi(getAssetRoute, async c => {
    const { assetId } = c.req.valid('param')
    const asset = await Asset.fromId(c.var.ctx, assetId)
    return serveAsset(c, asset.asset)
  })
  .openapi(deleteAssetRoute, async c => {
    const { assetId } = c.req.valid('param')
    await assetsService.deleteUnattachedAsset(c.var.ctx, { assetId })
    return c.body(null, 204)
  })
