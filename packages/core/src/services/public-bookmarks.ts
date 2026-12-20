import type { RequestContext } from '../context/context'
import { zSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import { zCursorV2 } from '@liteuni/litekeep-shared/schemas/pagination'
import { z } from 'zod'
import { List } from './lists'
import { parseInput } from './validation'

export const zGetPublicBookmarksInListSchema = z.object({
  listId: z.string(),
  token: z.string().nullish(),
  cursor: zCursorV2.nullish(),
  limit: z.number().optional().default(20),
  sortOrder: zSortOrder.exclude(['relevance']).optional().default('desc'),
})

export const publicBookmarksService = {
  async getPublicListMetadata(ctx: RequestContext, rawInput: { listId: string; token?: string | null }) {
    return List.getPublicListMetadata(ctx, rawInput.listId, rawInput.token ?? null)
  },

  async getPublicBookmarksInList(ctx: RequestContext, rawInput: z.input<typeof zGetPublicBookmarksInListSchema>) {
    const input = parseInput(zGetPublicBookmarksInListSchema, rawInput)
    return List.getPublicListContents(ctx, input.listId, input.token ?? null, {
      limit: input.limit,
      order: input.sortOrder,
      cursor: input.cursor,
    })
  },
}
