import type { OAuthProvider } from './auth'
import type { QueryParams } from './client'
import type { paths } from '@liteuni/litekeep-sdk'
import type { zAdminCreateUserSchema, zAdminUserSchema, updateUserSchema } from '@liteuni/litekeep-shared/schemas/admin'
import type { ZApiKeyScope } from '@liteuni/litekeep-shared/schemas/api-keys'
import type { ZBackup } from '@liteuni/litekeep-shared/schemas/backups'
import type {
  ZAssetType,
  ZBookmark,
  ZBookmarkSearchMode,
  ZNewBookmarkRequest,
  ZPublicBookmark,
  ZSortOrder,
  ZUpdateBookmarksRequest,
  zManipulatedTagSchema,
} from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZClientConfig } from '@liteuni/litekeep-shared/schemas/config'
import type { ZFeed } from '@liteuni/litekeep-shared/schemas/feeds'
import type { ZHighlight, ZHighlightColor, ZHighlightWithBookmark } from '@liteuni/litekeep-shared/schemas/highlights'
import type {
  ZImportSessionBookmarkStatus,
  ZImportSessionWithStats,
} from '@liteuni/litekeep-shared/schemas/import-sessions'
import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import type { ZSubmitProblemReport } from '@liteuni/litekeep-shared/schemas/problem-reports'
import type { ZPrompt } from '@liteuni/litekeep-shared/schemas/prompts'
import type { RuleEngineRule } from '@liteuni/litekeep-shared/schemas/rules'
import type {
  ZUserSettings,
  zUpdateUserSettingsSchema,
  zUserBookmarkCountsResponseSchema,
  zUserStatsResponseSchema,
  zWhoAmIResponseSchema,
  zWrappedStatsResponseSchema,
} from '@liteuni/litekeep-shared/schemas/users'
import type { ZWebhook, ZWebhookEvent } from '@liteuni/litekeep-shared/schemas/webhooks'
import type { z } from 'zod'
import { apiRequest, apiUpload, buildApiUrl, sdkClient, sdkData } from './client'

export type TagAttachmentSource = 'ai' | 'human'

export interface TagSummary {
  id: string
  name: string
  numBookmarks?: number
  numBookmarksByAttachedType?: Record<TagAttachmentSource, number>
}

export type WebClientConfig = ZClientConfig & {
  oauthProviders?: OAuthProvider[]
}

export type ZWhoAmIUser = z.infer<typeof zWhoAmIResponseSchema> & {
  role?: 'user' | 'admin' | null
}
export type ZUserBookmarkCounts = z.infer<typeof zUserBookmarkCountsResponseSchema>
export type ZUserStats = z.infer<typeof zUserStatsResponseSchema>
export type ZWrappedStats = z.infer<typeof zWrappedStatsResponseSchema>
export type ZUpdateUserSettingsInput = z.infer<typeof zUpdateUserSettingsSchema>
export type ZAdminUser = z.infer<typeof zAdminUserSchema>
export type ZAdminCreateUserInput = z.infer<typeof zAdminCreateUserSchema>
export type ZAdminUpdateUserInput = Omit<z.infer<typeof updateUserSchema>, 'userId'>
export type ZManipulatedTag = z.input<typeof zManipulatedTagSchema>

export interface UserStorageStats {
  totalAssetSize: number
  storageQuota: number | null
  totalAssets: number
  assetsByType: { type: string; count: number; totalSize: number }[]
}

export interface CollaboratorUserSummary {
  id: string
  name: string | null
  email: string
  image: string | null
}

export interface ListCollaborator {
  id: string
  userId: string
  role: 'viewer' | 'editor'
  status: string
  addedAt: string
  invitedAt: string
  user: CollaboratorUserSummary
}

export interface ListInvitationItem {
  id: string
  listId: string
  role: 'viewer' | 'editor'
  invitedAt: string
  list: {
    id: string
    name: string
    icon: string
    description: string | null
    owner: { id: string; name: string | null; email: string } | null
  }
}

export interface BookmarkListQuery extends QueryParams {
  archived?: boolean
  favourited?: boolean
  tagId?: string
  listId?: string
  rssFeedId?: string
  sortOrder?: ZSortOrder
  limit?: number
  cursor?: string
  includeContent?: boolean
}

export interface SearchBookmarksQuery extends QueryParams {
  q: string
  limit?: number
  cursor?: string
  sortOrder?: ZSortOrder
  searchMode?: ZBookmarkSearchMode
  includeContent?: boolean
}

export interface BrokenLinkItem {
  id: string
  url: string | null
  title: string | null
  isCrawling: boolean
  statusCode: number | null
  isCrawlingFailure: boolean
  crawledAt: string | null
  createdAt: string
}

export interface BookmarkContentResponse {
  bookmarkId: string
  bookmarkType: 'link' | 'text' | 'asset'
  format: string
  content: string
  contentVersion: string
  range: { start: number; end: number }
  nextCursor: string | null
  truncated: boolean
}

export interface ReadingProgress {
  readingProgressOffset: number
  readingProgressAnchor: string | null
  readingProgressPercent: number | null
}

export interface ApiKeySummary {
  id: string
  name: string
  createdAt: string
  keyId: string
  keyStart: string
  scopes: ZApiKeyScope[]
  lastUsedAt?: string | null
}

export interface ApiKeyCreated extends ApiKeySummary {
  key: string
}

export interface InviteRecord {
  id: string
  email: string
  createdAt: string
  invitedBy: {
    id: string
    name: string | null
    email: string
  }
}

export interface UploadBookmarkInput {
  file: File
  title?: string
  note?: string
  archived?: boolean
  favourited?: boolean
  source?: string
  onProgress?: (percent: number) => void
}

export const configApi = {
  get: async () => sdkData<WebClientConfig>(sdkClient.GET('/config')),
  health: async () => apiRequest<{ status: string; message: string }>('/api/health'),
  version: async () => apiRequest<{ version: string }>('/api/version'),
}

function withoutRelevanceSort<T extends { sortOrder?: ZSortOrder }>(
  query: T,
): Omit<T, 'sortOrder'> & { sortOrder?: 'asc' | 'desc' } {
  return {
    ...query,
    sortOrder: query.sortOrder === 'relevance' ? undefined : query.sortOrder,
  }
}

export const bookmarksApi = {
  list: async (query: BookmarkListQuery = {}, signal?: AbortSignal) =>
    sdkData<{ bookmarks: ZBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/bookmarks', {
        params: { query: withoutRelevanceSort(query) },
        signal,
      }),
    ),

  search: async (query: SearchBookmarksQuery, signal?: AbortSignal) =>
    sdkData<{ bookmarks: ZBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/bookmarks/search', {
        params: { query },
        signal,
      }),
    ),

  get: async (bookmarkId: string, includeContent = true, signal?: AbortSignal) =>
    sdkData<ZBookmark>(
      sdkClient.GET('/bookmarks/{bookmarkId}', {
        params: { path: { bookmarkId }, query: { includeContent } },
        signal,
      }),
    ),

  create: async (body: ZNewBookmarkRequest) =>
    sdkData<ZBookmark & { alreadyExists?: boolean }>(
      sdkClient.POST('/bookmarks', {
        body: body as paths['/bookmarks']['post']['requestBody'] extends { content: { 'application/json': infer T } }
          ? T
          : never,
      }),
    ),

  upload: async (input: UploadBookmarkInput, signal?: AbortSignal) => {
    const formData = new FormData()
    formData.append('file', input.file)
    if (input.title !== undefined && input.title.length > 0) {
      formData.append('title', input.title)
    }
    if (input.note !== undefined && input.note.length > 0) {
      formData.append('note', input.note)
    }
    if (input.archived !== undefined) {
      formData.append('archived', String(input.archived))
    }
    if (input.favourited !== undefined) {
      formData.append('favourited', String(input.favourited))
    }
    if (input.source !== undefined) {
      formData.append('source', input.source)
    }
    return apiUpload<ZBookmark>('/api/v1/bookmarks/upload', formData, {
      onProgress: input.onProgress,
      signal,
    })
  },

  update: async (bookmarkId: string, body: Omit<ZUpdateBookmarksRequest, 'bookmarkId'>) =>
    sdkData<ZBookmark>(
      sdkClient.PATCH('/bookmarks/{bookmarkId}', {
        params: { path: { bookmarkId } },
        body: body as paths['/bookmarks/{bookmarkId}']['patch']['requestBody'] extends {
          content: { 'application/json': infer T }
        }
          ? T
          : never,
      }),
    ),

  remove: async (bookmarkId: string) =>
    sdkData<void>(
      sdkClient.DELETE('/bookmarks/{bookmarkId}', {
        params: { path: { bookmarkId } },
      }),
    ),

  bulkUpdate: async (body: { bookmarkIds: string[]; archived?: boolean; favourited?: boolean }) =>
    sdkData<{ updatedCount: number }>(
      sdkClient.PATCH('/bookmarks/bulk', {
        body,
      }),
    ),

  bulkDelete: async (bookmarkIds: string[]) =>
    sdkData<{ deletedCount: number }>(
      sdkClient.DELETE('/bookmarks/bulk', {
        body: { bookmarkIds },
      }),
    ),

  checkUrl: async (url: string) =>
    sdkData<{ bookmarkId: string | null }>(
      sdkClient.GET('/bookmarks/check-url', {
        params: { query: { url } },
      }),
    ),

  brokenLinks: async () => sdkData<{ bookmarks: BrokenLinkItem[] }>(sdkClient.GET('/bookmarks/broken-links')),

  content: async (bookmarkId: string, query: { format?: string; maxChars?: number; cursor?: string } = {}) =>
    sdkData<BookmarkContentResponse>(
      sdkClient.GET('/bookmarks/{bookmarkId}/content', {
        params: {
          path: { bookmarkId },
          query: query as paths['/bookmarks/{bookmarkId}/content']['get']['parameters']['query'],
        },
      }),
    ),

  summarize: async (bookmarkId: string) =>
    sdkData<{ bookmarkId: string; summary: string }>(
      sdkClient.POST('/bookmarks/{bookmarkId}/summarize', {
        params: { path: { bookmarkId } },
      }),
    ),

  recrawl: async (bookmarkId: string, body?: { archiveFullPage?: boolean; storePdf?: boolean }) =>
    sdkData<void>(
      sdkClient.POST('/bookmarks/{bookmarkId}/recrawl', {
        params: { path: { bookmarkId } },
        body,
      }),
    ),

  preserveOfflineCopy: async (bookmarkId: string, kind: 'fullPageArchive' | 'pdf') =>
    sdkData<void>(
      sdkClient.POST('/bookmarks/{bookmarkId}/preserve-offline-copy', {
        params: { path: { bookmarkId } },
        body: { kind },
      }),
    ),

  preserveVideo: async (bookmarkId: string) =>
    sdkData<void>(
      sdkClient.POST('/bookmarks/{bookmarkId}/preserve-video', {
        params: { path: { bookmarkId } },
      }),
    ),

  getReadingProgress: async (bookmarkId: string) =>
    sdkData<ReadingProgress>(
      sdkClient.GET('/bookmarks/{bookmarkId}/reading-progress', {
        params: { path: { bookmarkId } },
      }),
    ),

  updateReadingProgress: async (bookmarkId: string, body: ReadingProgress) =>
    sdkData<void>(
      sdkClient.PUT('/bookmarks/{bookmarkId}/reading-progress', {
        params: { path: { bookmarkId } },
        body,
      }),
    ),

  lists: async (bookmarkId: string) =>
    sdkData<{ lists: ZBookmarkList[] }>(
      sdkClient.GET('/bookmarks/{bookmarkId}/lists', {
        params: { path: { bookmarkId } },
      }),
    ),

  highlights: async (bookmarkId: string) =>
    sdkData<{ highlights: ZHighlight[] }>(
      sdkClient.GET('/bookmarks/{bookmarkId}/highlights', {
        params: { path: { bookmarkId } },
      }),
    ),

  addTags: async (bookmarkId: string, tags: ZManipulatedTag[]) =>
    sdkData<{ attached: string[] }>(
      sdkClient.POST('/bookmarks/{bookmarkId}/tags', {
        params: { path: { bookmarkId } },
        body: { tags },
      }),
    ),

  removeTags: async (bookmarkId: string, tags: ZManipulatedTag[]) =>
    sdkData<{ detached: string[] }>(
      sdkClient.DELETE('/bookmarks/{bookmarkId}/tags', {
        params: { path: { bookmarkId } },
        body: { tags },
      }),
    ),

  attachAsset: async (bookmarkId: string, body: { id: string; assetType: ZAssetType }) =>
    sdkData<{ id: string; assetType: ZAssetType }>(
      sdkClient.POST('/bookmarks/{bookmarkId}/assets', {
        params: { path: { bookmarkId } },
        body,
      }),
    ),

  replaceAsset: async (bookmarkId: string, oldAssetId: string, newAssetId: string) =>
    sdkData<void>(
      sdkClient.PUT('/bookmarks/{bookmarkId}/assets/{assetId}', {
        params: { path: { bookmarkId, assetId: oldAssetId } },
        body: { assetId: newAssetId },
      }),
    ),

  detachAsset: async (bookmarkId: string, assetId: string) =>
    sdkData<void>(
      sdkClient.DELETE('/bookmarks/{bookmarkId}/assets/{assetId}', {
        params: { path: { bookmarkId, assetId } },
      }),
    ),

  exportUrl: (format: 'json' | 'netscape' = 'json') => buildApiUrl('/api/v1/bookmarks/export', { format }),
}

export const listsApi = {
  list: async () => sdkData<{ lists: ZBookmarkList[] }>(sdkClient.GET('/lists')),

  stats: async () => sdkData<{ stats: Record<string, number> }>(sdkClient.GET('/lists/stats')),

  get: async (listId: string) =>
    sdkData<ZBookmarkList>(sdkClient.GET('/lists/{listId}', { params: { path: { listId } } })),

  create: async (body: {
    name: string
    icon: string
    description?: string
    parentId?: string | null
    type?: 'manual' | 'smart'
    query?: string
    public?: boolean
  }) => sdkData<ZBookmarkList>(sdkClient.POST('/lists', { body })),

  update: async (listId: string, body: Record<string, unknown>) =>
    sdkData<ZBookmarkList>(
      sdkClient.PATCH('/lists/{listId}', {
        params: { path: { listId } },
        body,
      }),
    ),

  merge: async (body: { sourceId: string; targetId: string; deleteSourceAfterMerge: boolean }) =>
    sdkData<void>(sdkClient.POST('/lists/merge', { body })),

  previewSmartQuery: async (query: string) =>
    sdkData<{ count: number; sample: { id: string; title: string | null }[] }>(
      sdkClient.GET('/lists/preview-smart-query', { params: { query: { query } } }),
    ),

  remove: async (listId: string, deleteChildren = false) =>
    sdkData<void>(
      sdkClient.DELETE('/lists/{listId}', {
        params: { path: { listId }, query: { deleteChildren } },
      }),
    ),

  bookmarks: async (listId: string, query: { cursor?: string; limit?: number; sortOrder?: ZSortOrder } = {}) =>
    sdkData<{ bookmarks: ZBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/lists/{listId}/bookmarks', {
        params: {
          path: { listId },
          query: withoutRelevanceSort(query),
        },
      }),
    ),

  addBookmark: async (listId: string, bookmarkId: string) =>
    sdkData<void>(
      sdkClient.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId, bookmarkId } },
      }),
    ),

  removeBookmark: async (listId: string, bookmarkId: string) =>
    sdkData<void>(
      sdkClient.DELETE('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId, bookmarkId } },
      }),
    ),

  invitations: async () => sdkData<{ invitations: ListInvitationItem[] }>(sdkClient.GET('/lists/invitations')),

  acceptInvitation: async (invitationId: string) =>
    sdkData<void>(sdkClient.POST('/lists/invitations/{invitationId}/accept', { params: { path: { invitationId } } })),

  declineInvitation: async (invitationId: string) =>
    sdkData<void>(sdkClient.POST('/lists/invitations/{invitationId}/decline', { params: { path: { invitationId } } })),

  revokeInvitation: async (invitationId: string) =>
    sdkData<void>(sdkClient.DELETE('/lists/invitations/{invitationId}', { params: { path: { invitationId } } })),

  collaborators: async (listId: string) =>
    sdkData<{ collaborators: ListCollaborator[]; owner: CollaboratorUserSummary | null }>(
      sdkClient.GET('/lists/{listId}/collaborators', { params: { path: { listId } } }),
    ),

  inviteCollaborator: async (listId: string, body: { email: string; role: 'viewer' | 'editor' }) =>
    sdkData<{ invitationId: string }>(
      sdkClient.POST('/lists/{listId}/collaborators', {
        params: { path: { listId } },
        body,
      }),
    ),

  updateCollaborator: async (listId: string, userId: string, role: 'viewer' | 'editor') =>
    sdkData<void>(
      sdkClient.PATCH('/lists/{listId}/collaborators/{userId}', {
        params: { path: { listId, userId } },
        body: { role },
      }),
    ),

  removeCollaborator: async (listId: string, userId: string) =>
    sdkData<void>(
      sdkClient.DELETE('/lists/{listId}/collaborators/{userId}', {
        params: { path: { listId, userId } },
      }),
    ),

  leave: async (listId: string) =>
    sdkData<void>(sdkClient.POST('/lists/{listId}/leave', { params: { path: { listId } } })),

  getRssToken: async (listId: string) =>
    sdkData<{ token: string | null }>(sdkClient.GET('/lists/{listId}/rss-token', { params: { path: { listId } } })),

  createRssToken: async (listId: string) =>
    sdkData<{ token: string }>(sdkClient.POST('/lists/{listId}/rss-token', { params: { path: { listId } } })),

  deleteRssToken: async (listId: string) =>
    sdkData<void>(sdkClient.DELETE('/lists/{listId}/rss-token', { params: { path: { listId } } })),

  publicMeta: async (listId: string, token?: string) =>
    apiRequest<{
      userId: string
      name: string
      description: string | null
      icon: string
      ownerName: string | null
    }>(`/api/public/lists/${listId}`, {
      query: token !== undefined ? { token } : undefined,
    }),

  publicBookmarks: async (
    listId: string,
    query: { cursor?: string; limit?: number; sortOrder?: ZSortOrder; token?: string } = {},
  ) =>
    apiRequest<{
      list: { icon: string; name: string; description: string | null; ownerName: string | null; numItems: number }
      bookmarks: ZPublicBookmark[]
      nextCursor: string | null
    }>(`/api/public/lists/${listId}/bookmarks`, { query }),
}

export const tagsApi = {
  list: async (
    query: {
      nameContains?: string
      ids?: string
      attachedBy?: TagAttachmentSource | 'none'
      sort?: string
      cursor?: string
      limit?: number
    } = {},
  ) =>
    sdkData<{ tags: TagSummary[]; nextCursor: string | null }>(
      sdkClient.GET('/tags', { params: { query: query as paths['/tags']['get']['parameters']['query'] } }),
    ),

  get: async (tagId: string) => sdkData<TagSummary>(sdkClient.GET('/tags/{tagId}', { params: { path: { tagId } } })),

  create: async (name: string) => sdkData<{ id: string; name: string }>(sdkClient.POST('/tags', { body: { name } })),

  update: async (tagId: string, name: string) =>
    sdkData<TagSummary>(sdkClient.PATCH('/tags/{tagId}', { params: { path: { tagId } }, body: { name } })),

  remove: async (tagId: string) => sdkData<void>(sdkClient.DELETE('/tags/{tagId}', { params: { path: { tagId } } })),

  merge: async (intoTagId: string, fromTagIds: string[]) =>
    sdkData<{ mergedIntoTagId: string; deletedTags: string[] }>(
      sdkClient.POST('/tags/merge', { body: { intoTagId, fromTagIds } }),
    ),

  deleteUnused: async () => sdkData<{ deletedTags: number }>(sdkClient.DELETE('/tags/unused')),

  bookmarks: async (tagId: string, query: { cursor?: string; limit?: number; sortOrder?: ZSortOrder } = {}) =>
    sdkData<{ bookmarks: ZBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/tags/{tagId}/bookmarks', {
        params: {
          path: { tagId },
          query: withoutRelevanceSort(query),
        },
      }),
    ),
}

export const highlightsApi = {
  list: async (query: { cursor?: string; limit?: number; color?: ZHighlightColor } = {}) =>
    sdkData<{ highlights: ZHighlightWithBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/highlights', { params: { query } }),
    ),

  search: async (query: { q: string; cursor?: string; limit?: number; color?: ZHighlightColor }) =>
    sdkData<{ highlights: ZHighlightWithBookmark[]; nextCursor: string | null }>(
      sdkClient.GET('/highlights/search', { params: { query } }),
    ),

  create: async (body: {
    bookmarkId: string
    startOffset: number
    endOffset: number
    color: ZHighlightColor
    text: string
    note?: string | null
  }) => sdkData<ZHighlight>(sdkClient.POST('/highlights', { body: { ...body, note: body.note ?? null } })),

  update: async (highlightId: string, body: { color?: ZHighlightColor; note?: string | null }) =>
    sdkData<ZHighlight>(
      sdkClient.PATCH('/highlights/{highlightId}', {
        params: { path: { highlightId } },
        body,
      }),
    ),

  remove: async (highlightId: string) =>
    sdkData<ZHighlight>(sdkClient.DELETE('/highlights/{highlightId}', { params: { path: { highlightId } } })),
}

export const feedsApi = {
  list: async () => sdkData<{ feeds: ZFeed[] }>(sdkClient.GET('/feeds')),

  get: async (feedId: string) => sdkData<ZFeed>(sdkClient.GET('/feeds/{feedId}', { params: { path: { feedId } } })),

  create: async (body: { name: string; url: string; enabled?: boolean; importTags?: boolean }) =>
    sdkData<ZFeed>(sdkClient.POST('/feeds', { body })),

  update: async (feedId: string, body: { name?: string; url?: string; enabled?: boolean; importTags?: boolean }) =>
    sdkData<ZFeed>(sdkClient.PATCH('/feeds/{feedId}', { params: { path: { feedId } }, body })),

  remove: async (feedId: string) =>
    sdkData<void>(sdkClient.DELETE('/feeds/{feedId}', { params: { path: { feedId } } })),

  fetchNow: async (feedId: string) =>
    sdkData<void>(sdkClient.POST('/feeds/{feedId}/fetch', { params: { path: { feedId } } })),
}

export const assetsApi = {
  list: async (query: { limit?: number; cursor?: string; sortBy?: string } = {}) =>
    sdkData<{
      assets: { id: string; contentType: string; size: number; fileName: string | null; bookmarkId: string | null }[]
      nextCursor: string | null
      totalCount: number
      totalSize: number
    }>(sdkClient.GET('/assets', { params: { query: query as paths['/assets']['get']['parameters']['query'] } })),

  upload: async (file: File, onProgress?: (percent: number) => void, signal?: AbortSignal) => {
    const formData = new FormData()
    formData.append('file', file)
    return apiUpload<{ assetId: string; contentType: string; size: number; fileName: string }>(
      '/api/v1/assets',
      formData,
      { onProgress, signal },
    )
  },

  remove: async (assetId: string) =>
    sdkData<void>(sdkClient.DELETE('/assets/{assetId}', { params: { path: { assetId } } })),

  contentUrl: (assetId: string, download = false) =>
    buildApiUrl(`/api/assets/${assetId}`, download ? { download: 1 } : undefined),

  publicUrl: (assetId: string, token?: string) =>
    buildApiUrl(`/api/public/assets/${assetId}`, token !== undefined ? { token } : undefined),
}

export const usersApi = {
  me: async () => sdkData<ZWhoAmIUser>(sdkClient.GET('/users/me')),

  updateProfile: async (name: string) => sdkData<void>(sdkClient.PATCH('/users/me/profile', { body: { name } })),

  updateAvatar: async (assetId: string | null) =>
    sdkData<void>(sdkClient.PATCH('/users/me/avatar', { body: { assetId } })),

  deleteAccount: async (password?: string) =>
    sdkData<void>(sdkClient.DELETE('/users/me', { body: password !== undefined ? { password } : {} })),

  getSettings: async () => sdkData<ZUserSettings>(sdkClient.GET('/users/me/settings')),

  updateSettings: async (body: ZUpdateUserSettingsInput) =>
    sdkData<void>(
      sdkClient.PATCH('/users/me/settings', {
        body,
      }),
    ),

  stats: async () => sdkData<ZUserStats>(sdkClient.GET('/users/me/stats')),

  bookmarkCounts: async () => sdkData<ZUserBookmarkCounts>(sdkClient.GET('/users/me/bookmark-counts')),

  storage: async () => sdkData<UserStorageStats>(sdkClient.GET('/users/me/storage')),

  hasWrapped: async () => sdkData<{ hasWrapped: boolean }>(sdkClient.GET('/users/me/has-wrapped')),

  wrapped: async () => sdkData<ZWrappedStats>(sdkClient.GET('/users/me/wrapped')),
}

export const apiKeysApi = {
  list: async () => sdkData<{ keys: ApiKeySummary[] }>(sdkClient.GET('/api-keys')),

  create: async (body: { name: string; scopes?: ZApiKeyScope[] }) =>
    sdkData<ApiKeyCreated>(sdkClient.POST('/api-keys', { body })),

  regenerate: async (id: string) =>
    sdkData<ApiKeyCreated>(sdkClient.POST('/api-keys/{id}/regenerate', { params: { path: { id } } })),

  remove: async (id: string) => sdkData<void>(sdkClient.DELETE('/api-keys/{id}', { params: { path: { id } } })),
}

export const backupsApi = {
  list: async () => sdkData<{ backups: ZBackup[] }>(sdkClient.GET('/backups')),

  create: async () => sdkData<ZBackup>(sdkClient.POST('/backups')),

  remove: async (backupId: string) =>
    sdkData<void>(sdkClient.DELETE('/backups/{backupId}', { params: { path: { backupId } } })),

  downloadUrl: (backupId: string) => buildApiUrl(`/api/v1/backups/${backupId}/download`),
}

export const rulesApi = {
  list: async () => sdkData<{ rules: RuleEngineRule[] }>(sdkClient.GET('/rules')),

  create: async (body: Omit<RuleEngineRule, 'id'>) => sdkData<RuleEngineRule>(sdkClient.POST('/rules', { body })),

  update: async (ruleId: string, body: Partial<RuleEngineRule>) =>
    sdkData<RuleEngineRule>(
      sdkClient.PATCH('/rules/{ruleId}', {
        params: { path: { ruleId } },
        body: body as paths['/rules/{ruleId}']['patch']['requestBody'] extends {
          content: { 'application/json': infer T }
        }
          ? T
          : never,
      }),
    ),

  remove: async (ruleId: string) =>
    sdkData<void>(sdkClient.DELETE('/rules/{ruleId}', { params: { path: { ruleId } } })),
}

export const promptsApi = {
  list: async () => sdkData<{ prompts: ZPrompt[] }>(sdkClient.GET('/prompts')),

  create: async (body: Omit<ZPrompt, 'id'>) => sdkData<ZPrompt>(sdkClient.POST('/prompts', { body })),

  update: async (promptId: string, body: Partial<ZPrompt>) =>
    sdkData<ZPrompt>(sdkClient.PATCH('/prompts/{promptId}', { params: { path: { promptId } }, body })),

  remove: async (promptId: string) =>
    sdkData<void>(sdkClient.DELETE('/prompts/{promptId}', { params: { path: { promptId } } })),
}

export const webhooksApi = {
  list: async () => sdkData<{ webhooks: ZWebhook[] }>(sdkClient.GET('/webhooks')),

  create: async (body: { url: string; events: ZWebhookEvent[]; token?: string }) =>
    sdkData<ZWebhook>(sdkClient.POST('/webhooks', { body })),

  update: async (webhookId: string, body: { url?: string; events?: ZWebhookEvent[]; token?: string }) =>
    sdkData<ZWebhook>(sdkClient.PATCH('/webhooks/{webhookId}', { params: { path: { webhookId } }, body })),

  remove: async (webhookId: string) =>
    sdkData<void>(sdkClient.DELETE('/webhooks/{webhookId}', { params: { path: { webhookId } } })),
}

export const importSessionsApi = {
  list: async () => sdkData<{ sessions: ZImportSessionWithStats[] }>(sdkClient.GET('/import-sessions')),

  create: async (body: { name: string; rootListId?: string }) =>
    sdkData<{ id: string }>(sdkClient.POST('/import-sessions', { body })),

  get: async (id: string) =>
    sdkData<ZImportSessionWithStats>(sdkClient.GET('/import-sessions/{id}', { params: { path: { id } } })),

  remove: async (id: string) =>
    sdkData<{ success: boolean }>(sdkClient.DELETE('/import-sessions/{id}', { params: { path: { id } } })),

  addBookmarks: async (id: string, bookmarks: unknown[]) =>
    sdkData<void>(
      sdkClient.POST('/import-sessions/{id}/bookmarks', {
        params: { path: { id } },
        body: { bookmarks } as NonNullable<
          paths['/import-sessions/{id}/bookmarks']['post']['requestBody']
        >['content']['application/json'],
      }),
    ),

  finalize: async (id: string) =>
    sdkData<void>(sdkClient.POST('/import-sessions/{id}/finalize', { params: { path: { id } } })),

  pause: async (id: string) =>
    sdkData<void>(sdkClient.POST('/import-sessions/{id}/pause', { params: { path: { id } } })),

  resume: async (id: string) =>
    sdkData<void>(sdkClient.POST('/import-sessions/{id}/resume', { params: { path: { id } } })),

  results: async (
    id: string,
    query: {
      filter?: 'all' | 'accepted' | 'rejected' | 'skipped_duplicate' | 'pending'
      cursor?: string
      limit?: number
    } = {},
  ) =>
    sdkData<{
      items: {
        id: string
        url: string
        title: string | null
        status: ZImportSessionBookmarkStatus
        resultBookmarkId: string | null
      }[]
      nextCursor: string | null
    }>(sdkClient.GET('/import-sessions/{id}/results', { params: { path: { id }, query } })),
}

export const invitesApi = {
  list: async () => sdkData<{ invites: InviteRecord[] }>(sdkClient.GET('/invites')),

  create: async (email: string) =>
    sdkData<{ id: string; email: string }>(sdkClient.POST('/invites', { body: { email } })),

  resend: async (inviteId: string) =>
    sdkData<{ id: string; email: string }>(
      sdkClient.POST('/invites/{inviteId}/resend', { params: { path: { inviteId } } }),
    ),

  remove: async (inviteId: string) =>
    sdkData<{ success: boolean }>(sdkClient.DELETE('/invites/{inviteId}', { params: { path: { inviteId } } })),

  inspect: async (token: string) =>
    sdkData<{ email: string; expired: boolean }>(sdkClient.GET('/invites/{token}', { params: { path: { token } } })),

  accept: async (token: string, body: { name: string; password: string }) =>
    sdkData<{ id: string; name: string; email: string }>(
      sdkClient.POST('/invites/{token}/accept', { params: { path: { token } }, body }),
    ),
}

export const adminApi = {
  stats: async () => sdkData<{ numUsers: number; numBookmarks: number }>(sdkClient.GET('/admin/stats')),

  connections: async () => sdkData<Record<string, unknown>>(sdkClient.GET('/admin/connections')),

  users: async () => sdkData<{ users: ZAdminUser[] }>(sdkClient.GET('/admin/users')),

  user: async (userId: string) =>
    sdkData<ZAdminUser>(sdkClient.GET('/admin/users/{userId}', { params: { path: { userId } } })),

  userStats: async () => sdkData<Record<string, unknown>>(sdkClient.GET('/admin/users/stats')),

  createUser: async (body: ZAdminCreateUserInput) =>
    sdkData<ZAdminUser>(
      sdkClient.POST('/admin/users', {
        body,
      }),
    ),

  updateUser: async (userId: string, body: ZAdminUpdateUserInput) =>
    sdkData<{ success: boolean }>(sdkClient.PATCH('/admin/users/{userId}', { params: { path: { userId } }, body })),

  deleteUser: async (userId: string) =>
    sdkData<void>(sdkClient.DELETE('/admin/users/{userId}', { params: { path: { userId } } })),

  resetUserPassword: async (userId: string, newPassword: string, newPasswordConfirm: string) =>
    sdkData<{ success: boolean }>(
      sdkClient.POST('/admin/users/{userId}/reset-password', {
        params: { path: { userId } },
        body: { newPassword, newPasswordConfirm },
      }),
    ),

  purgeOverQuota: async (userId: string, dryRun = false) =>
    sdkData<Record<string, unknown>>(
      sdkClient.POST('/admin/users/{userId}/purge-over-quota', {
        params: { path: { userId } },
        body: { dryRun },
      }),
    ),

  jobsStats: async () => sdkData<Record<string, unknown>>(sdkClient.GET('/admin/jobs/stats')),

  triggerJob: async (
    job: 'recrawl' | 'reindex' | 'inference' | 'embeddings' | 'reprocess-assets',
    options: {
      modifiedWithinSeconds?: number
      crawlStatus?: 'success' | 'failure' | 'pending' | 'all'
      runInference?: boolean
      type?: 'tag' | 'summarize'
      status?: 'success' | 'failure' | 'pending' | 'all'
    } = {},
  ) => {
    switch (job) {
      case 'recrawl':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/jobs/trigger/recrawl', {
            body: {
              modifiedWithinSeconds: options.modifiedWithinSeconds,
              crawlStatus: options.crawlStatus,
              runInference: options.runInference,
            },
          }),
        )
      case 'reindex':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/jobs/trigger/reindex', {
            body: { modifiedWithinSeconds: options.modifiedWithinSeconds },
          }),
        )
      case 'inference':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/jobs/trigger/inference', {
            body: {
              modifiedWithinSeconds: options.modifiedWithinSeconds,
              type: options.type ?? 'tag',
              status: options.status,
            },
          }),
        )
      case 'embeddings':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/jobs/trigger/embeddings', {
            body: {
              modifiedWithinSeconds: options.modifiedWithinSeconds,
              status: options.status === 'success' ? 'all' : options.status,
            },
          }),
        )
      case 'reprocess-assets':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/jobs/trigger/reprocess-assets', {
            body: { modifiedWithinSeconds: options.modifiedWithinSeconds },
          }),
        )
    }
  },

  maintenance: async (body: Record<string, unknown>) =>
    sdkData<{ success: boolean }>(
      sdkClient.POST('/admin/maintenance', {
        body: body as paths['/admin/maintenance']['post']['requestBody'] extends {
          content: { 'application/json': infer T }
        }
          ? T
          : never,
      }),
    ),

  bookmarkDebug: async (bookmarkId: string) =>
    sdkData<Record<string, unknown>>(
      sdkClient.GET('/admin/bookmarks/{bookmarkId}/debug', { params: { path: { bookmarkId } } }),
    ),

  triggerBookmarkAction: async (
    bookmarkId: string,
    action: 'recrawl' | 'reindex' | 'regenerate-embedding' | 'retag' | 'resummarize',
  ) => {
    switch (action) {
      case 'recrawl':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/bookmarks/{bookmarkId}/recrawl', { params: { path: { bookmarkId } } }),
        )
      case 'reindex':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/bookmarks/{bookmarkId}/reindex', { params: { path: { bookmarkId } } }),
        )
      case 'regenerate-embedding':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/bookmarks/{bookmarkId}/regenerate-embedding', { params: { path: { bookmarkId } } }),
        )
      case 'retag':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/bookmarks/{bookmarkId}/retag', { params: { path: { bookmarkId } } }),
        )
      case 'resummarize':
        return sdkData<{ success: boolean }>(
          sdkClient.POST('/admin/bookmarks/{bookmarkId}/resummarize', { params: { path: { bookmarkId } } }),
        )
    }
  },
}

export const problemReportsApi = {
  submit: async (body: ZSubmitProblemReport) =>
    sdkData<{ reportId: string }>(sdkClient.POST('/problem-reports', { body })),
}
