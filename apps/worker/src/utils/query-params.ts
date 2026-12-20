import { z } from '@hono/zod-openapi'
import { zBookmarkSearchMode, zSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'

export const zStringBool = z
  .string()
  .refine(val => val === 'true' || val === 'false', 'Must be true or false')
  .transform(val => val === 'true')
  .openapi({ type: 'boolean' })

export const zIncludeContentQuery = z.object({
  includeContent: zStringBool.optional().prefault('false').openapi({
    type: 'boolean',
    default: false,
    description:
      "If set to true, the bookmark's full content (HTML, text, etc.) will be included in the response. Set to false for lighter responses when only metadata is needed.",
  }),
})

export const zGetBookmarkQuery = z
  .object({
    sortOrder: zSortOrder
      .exclude([zSortOrder.enum.relevance])
      .optional()
      .default(zSortOrder.enum.desc)
      .describe("Sort order by creation date. Defaults to 'desc'."),
  })
  .extend(zIncludeContentQuery.shape)

export const zGetBookmarkSearchQuery = z
  .object({
    sortOrder: zSortOrder
      .optional()
      .default(zSortOrder.enum.relevance)
      .describe("Sort order for results. Defaults to 'relevance'. Use 'asc' or 'desc' for date-based sorting."),
    searchMode: zBookmarkSearchMode
      .optional()
      .default('fts')
      .describe(
        "Search strategy. 'fts' uses full-text search, 'semantic' uses bookmark embeddings, and 'hybrid' fuses a fixed candidate window from both.",
      ),
  })
  .extend(zIncludeContentQuery.shape)
