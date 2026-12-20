import type { LitekeepApiSchemas, paths } from '@liteuni/litekeep-sdk'
import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import { createLitekeepClient as createSdkClient } from '@liteuni/litekeep-sdk'
import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'

type JsonRequestBody<Op extends { requestBody?: { content: { 'application/json': unknown } } }> = NonNullable<
  Op['requestBody']
>['content']['application/json']

type CreateBookmarkBody = JsonRequestBody<paths['/bookmarks']['post']>
type PatchBookmarkBody = JsonRequestBody<paths['/bookmarks/{bookmarkId}']['patch']>
type ManipulatedTagInput = JsonRequestBody<paths['/bookmarks/{bookmarkId}/tags']['post']>['tags'][number]

export interface ApiClientConfig {
  address: string
  apiKey?: string
  customHeaders?: Record<string, string>
}

export type ApiUserProfile = paths['/users/me']['get']['responses'][200]['content']['application/json']
export type ApiKeyExchangeResponse =
  paths['/api-keys/exchange']['post']['responses'][201]['content']['application/json']
export type ApiTag = LitekeepApiSchemas['Tag']
export type SaveBookmarkResponse = ZBookmark & { alreadyExists?: boolean }

/**
 * HTTP error returned by the LiteKeep server API
 */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

function toOptionalDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined
  return value === null ? null : new Date(value)
}

function normalizeBookmark(raw: LitekeepApiSchemas['Bookmark'] & { alreadyExists?: boolean }): SaveBookmarkResponse {
  const content: ZBookmark['content'] =
    raw.content.type === BookmarkTypes.LINK
      ? {
          ...raw.content,
          crawledAt: toOptionalDate(raw.content.crawledAt),
          datePublished: toOptionalDate(raw.content.datePublished),
          dateModified: toOptionalDate(raw.content.dateModified),
        }
      : raw.content

  return {
    ...raw,
    firstCreatedAt: raw.firstCreatedAt !== undefined ? new Date(raw.firstCreatedAt) : undefined,
    createdAt: new Date(raw.createdAt),
    modifiedAt: raw.modifiedAt === null ? null : new Date(raw.modifiedAt),
    content,
  }
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const payload = (await response.json()) as { message?: string; error?: string; code?: string }
      const message = payload.message ?? payload.error ?? `Request failed with status ${response.status}`
      return new ApiError(response.status, message, payload.code)
    } catch {
      return new ApiError(response.status, `Request failed with status ${response.status}`)
    }
  }
  const text = await response.text()
  return new ApiError(response.status, text !== '' ? text : `Request failed with status ${response.status}`)
}

async function requireData<T>(promise: Promise<{ data?: T }>): Promise<T> {
  const { data } = await promise
  return data as T
}

/**
 * Creates a typed REST client backed by `@liteuni/litekeep-sdk` for a configured server
 */
export function createLitekeepClient(config: ApiClientConfig) {
  const baseUrl = config.address.replace(/\/+$/, '')
  const headers = new Headers(config.customHeaders)
  if (config.apiKey !== undefined && config.apiKey !== '') {
    headers.set('Authorization', `Bearer ${config.apiKey}`)
  }

  const sdk = createSdkClient({
    baseUrl: baseUrl !== '' ? `${baseUrl}/api/v1` : '',
    headers,
    fetch: async input => globalThis.fetch(input),
  })

  sdk.use({
    onRequest() {
      if (baseUrl === '') {
        throw new ApiError(0, 'Server address is not configured')
      }
    },
    async onResponse({ response }) {
      if (!response.ok) {
        throw await parseErrorResponse(response)
      }
    },
  })

  return {
    async getMe(): Promise<ApiUserProfile> {
      return requireData(sdk.GET('/users/me'))
    },

    async validateApiKey(apiKey: string): Promise<{ success: boolean }> {
      return requireData(sdk.POST('/api-keys/validate', { body: { apiKey } }))
    },

    async exchangeApiKey(params: {
      keyName: string
      email: string
      password: string
      scopes?: paths['/api-keys/exchange']['post']['requestBody']['content']['application/json']['scopes']
    }): Promise<ApiKeyExchangeResponse> {
      return requireData(sdk.POST('/api-keys/exchange', { body: params }))
    },

    async deleteApiKey(apiKeyId: string): Promise<void> {
      await sdk.DELETE('/api-keys/{id}', { params: { path: { id: apiKeyId } } })
    },

    async checkUrl(url: string): Promise<{ bookmarkId: string | null }> {
      return requireData(sdk.GET('/bookmarks/check-url', { params: { query: { url } } }))
    },

    async createBookmark(payload: CreateBookmarkBody): Promise<SaveBookmarkResponse> {
      const created = await requireData(sdk.POST('/bookmarks', { body: payload }))
      return normalizeBookmark(created)
    },

    async uploadSingleFileBookmark(
      url: string,
      html: string,
      ifExists: 'skip' | 'overwrite' | 'overwrite-recrawl' | 'append' | 'append-recrawl' = 'append',
    ): Promise<SaveBookmarkResponse> {
      const formData = new FormData()
      formData.append('url', url)
      formData.append('file', new Blob([html], { type: 'text/html' }), 'snapshot.html')

      const created = await requireData(
        sdk.POST('/bookmarks/singlefile', {
          params: { query: { ifexists: ifExists } },
          body: { url, file: html },
          // Bypass Request(body: FormData) construction so Vitest jsdom Blob serialization does not throw
          bodySerializer: () => undefined,
          fetch: async req => globalThis.fetch(req.url, { method: req.method, headers: req.headers, body: formData }),
        }),
      )
      return normalizeBookmark(created)
    },

    async getBookmark(bookmarkId: string): Promise<ZBookmark> {
      const bookmark = await requireData(sdk.GET('/bookmarks/{bookmarkId}', { params: { path: { bookmarkId } } }))
      return normalizeBookmark(bookmark)
    },

    async updateBookmark(bookmarkId: string, patch: PatchBookmarkBody): Promise<ZBookmark> {
      const updated = await requireData(
        sdk.PATCH('/bookmarks/{bookmarkId}', {
          params: { path: { bookmarkId } },
          body: patch,
        }),
      )
      return normalizeBookmark(updated)
    },

    async deleteBookmark(bookmarkId: string): Promise<void> {
      await sdk.DELETE('/bookmarks/{bookmarkId}', { params: { path: { bookmarkId } } })
    },

    async listTags(): Promise<{ tags: ApiTag[]; nextCursor: string | null }> {
      return requireData(sdk.GET('/tags', { params: { query: { limit: 500 } } }))
    },

    async attachTags(bookmarkId: string, tags: ManipulatedTagInput[]): Promise<{ attached: string[] }> {
      return requireData(
        sdk.POST('/bookmarks/{bookmarkId}/tags', {
          params: { path: { bookmarkId } },
          body: { tags },
        }),
      )
    },

    async detachTags(bookmarkId: string, tags: ManipulatedTagInput[]): Promise<{ detached: string[] }> {
      return requireData(
        sdk.DELETE('/bookmarks/{bookmarkId}/tags', {
          params: { path: { bookmarkId } },
          body: { tags },
        }),
      )
    },

    async listLists(): Promise<{ lists: ZBookmarkList[] }> {
      return requireData(sdk.GET('/lists'))
    },

    async getBookmarkLists(bookmarkId: string): Promise<{ lists: ZBookmarkList[] }> {
      return requireData(sdk.GET('/bookmarks/{bookmarkId}/lists', { params: { path: { bookmarkId } } }))
    },

    async addBookmarkToList(listId: string, bookmarkId: string): Promise<void> {
      await sdk.PUT('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId, bookmarkId } },
      })
    },

    async removeBookmarkFromList(listId: string, bookmarkId: string): Promise<void> {
      await sdk.DELETE('/lists/{listId}/bookmarks/{bookmarkId}', {
        params: { path: { listId, bookmarkId } },
      })
    },
  }
}
