import type {
  zUserBookmarkCountsResponseSchema,
  zUserSettingsSchema,
  zUserStatsResponseSchema,
  zWrappedStatsResponseSchema,
} from '@liteuni/litekeep-shared/schemas/users'
import type { z } from 'zod'

export type ZUserBookmarkCounts = z.infer<typeof zUserBookmarkCountsResponseSchema>
export type ZUserSettings = z.infer<typeof zUserSettingsSchema>
export type ZUserStats = z.infer<typeof zUserStatsResponseSchema>
export type ZWrappedStats = z.infer<typeof zWrappedStatsResponseSchema>
