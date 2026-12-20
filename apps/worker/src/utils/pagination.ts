import type { ZCursor } from '@liteuni/litekeep-shared/schemas/pagination'
import { z } from '@hono/zod-openapi'
import { MAX_NUM_BOOKMARKS_PER_PAGE } from '@liteuni/litekeep-shared/constants'

const zCursorParam = z
  .string()
  .refine(val => {
    const idx = val.indexOf('_')
    return idx !== -1 && !Number.isNaN(new Date(val.slice(idx + 1)).getTime())
  }, 'Must be a valid cursor')
  .transform(val => {
    const idx = val.indexOf('_')
    const id = val.slice(0, idx)
    const createdAt = val.slice(idx + 1)
    return { id, createdAt: new Date(createdAt) }
  })
  .openapi('Cursor', {
    type: 'string',
    description: 'An opaque cursor string for pagination.',
  })

export const zPagination = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_NUM_BOOKMARKS_PER_PAGE)
    .optional()
    .describe('Maximum number of items to return per page.'),
  cursor: zCursorParam.optional().describe('Cursor from a previous response to fetch the next page.'),
})

/** Serializes V2 date+id cursors into string tokens for REST pagination */
export function adaptPagination<T extends { nextCursor: ZCursor | null }>(input: T) {
  const { nextCursor, ...rest } = input
  if (!nextCursor) {
    return { ...rest, nextCursor: null }
  }
  return {
    ...rest,
    nextCursor: `${nextCursor.id}_${nextCursor.createdAt.toISOString()}`,
  }
}
