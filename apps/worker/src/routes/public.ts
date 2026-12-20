import { createRoute, z } from '@hono/zod-openapi'
import { publicBookmarksService } from '@liteuni/litekeep-core'
import { assets } from '@liteuni/litekeep-db/schema'
import { getServerConfig } from '@liteuni/litekeep-shared/config'
import { zAssetSignedTokenSchema } from '@liteuni/litekeep-shared/schemas/assets'
import { zSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { verifySignedToken } from '@liteuni/litekeep-shared/signed-tokens'
import { and, eq } from 'drizzle-orm'
import { createOpenApiSubApp } from '../openapi/hono'
import { serveAsset } from '../utils/assets'
import { respondWithHttpCache, stripTokenQueryParam } from '../utils/http-cache'
import { adaptPagination, zPagination } from '../utils/pagination'

const getPublicListMetadataRoute = createRoute({
  method: 'get',
  path: '/lists/{listId}',
  hide: true,
  request: {
    params: z.object({ listId: z.string() }),
    query: z.object({
      token: z.string().min(1).optional(),
    }),
  },
  responses: {
    200: { description: 'Public list metadata.' },
  },
})

const getPublicListBookmarksRoute = createRoute({
  method: 'get',
  path: '/lists/{listId}/bookmarks',
  hide: true,
  request: {
    params: z.object({ listId: z.string() }),
    query: z
      .object({
        token: z.string().min(1).optional(),
        sortOrder: zSortOrder.exclude(['relevance']).optional().default('desc'),
      })
      .extend(zPagination.shape),
  },
  responses: {
    200: { description: 'Public list bookmarks.' },
  },
})

const getPublicAssetRoute = createRoute({
  method: 'get',
  path: '/assets/{assetId}',
  hide: true,
  request: {
    params: z.object({ assetId: z.string() }),
    query: z.object({
      token: z.string(),
    }),
  },
  responses: {
    200: { description: 'Signed asset binary response.' },
  },
})

export const publicRoute = createOpenApiSubApp()
  .openapi(getPublicListMetadataRoute, async c => {
    const { listId } = c.req.valid('param')
    const { token } = c.req.valid('query')
    const metadata = await publicBookmarksService.getPublicListMetadata(c.var.ctx, {
      listId,
      token: token ?? null,
    })
    return respondWithHttpCache(c, JSON.stringify(metadata), {
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
      edgeCacheKey: stripTokenQueryParam(c.req.url),
    })
  })
  .openapi(getPublicListBookmarksRoute, async c => {
    const { listId } = c.req.valid('param')
    const query = c.req.valid('query')
    const result = await publicBookmarksService.getPublicBookmarksInList(c.var.ctx, {
      listId,
      token: query.token ?? null,
      cursor: query.cursor,
      limit: query.limit,
      sortOrder: query.sortOrder,
    })
    return c.json(adaptPagination(result), 200)
  })
  .openapi(getPublicAssetRoute, async c => {
    const { assetId } = c.req.valid('param')
    const verified = await verifySignedToken(
      c.req.valid('query').token,
      getServerConfig(c.env).signingSecret(),
      zAssetSignedTokenSchema,
    )
    if (!verified || verified.payload.assetId !== assetId) {
      return c.json({ code: 'FORBIDDEN', error: 'Invalid or expired token', message: 'Invalid or expired token' }, 403)
    }

    const assetDb = await c.var.ctx.db.query.assets.findFirst({
      where: and(eq(assets.id, assetId), eq(assets.userId, verified.payload.userId)),
    })
    if (!assetDb) {
      return c.json({ code: 'NOT_FOUND', error: 'Asset not found', message: 'Asset not found' }, 404)
    }

    return serveAsset(c, assetDb, { cacheVisibility: 'public' })
  })
