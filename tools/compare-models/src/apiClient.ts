import type { Bookmark } from './types'
import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { config } from './config'

export class LitekeepAPIClient {
  private readonly client: ReturnType<typeof createLitekeepClient>

  constructor() {
    this.client = createLitekeepClient({
      baseUrl: `${config.LITEKEEP_SERVER_ADDR.replace(/\/+$/, '')}/api/v1`,
      headers: {
        'Content-Type': 'application/json',
        authorization: `Bearer ${config.LITEKEEP_API_KEY}`,
      },
    })
  }

  async fetchBookmarks(limit: number): Promise<Bookmark[]> {
    const bookmarks: Bookmark[] = []
    let cursor: string | null = null

    while (bookmarks.length < limit) {
      const query: {
        limit: number
        includeContent: boolean
        archived: boolean
        cursor?: string
      } = {
        limit: Math.min(limit - bookmarks.length, 50),
        includeContent: true,
        archived: false,
      }
      if (cursor !== null && cursor !== '') {
        query.cursor = cursor
      }

      const { data, response, error } = await this.client.GET('/bookmarks', {
        params: { query },
      })
      if (error !== undefined) {
        throw new Error(`Failed to fetch bookmarks: ${JSON.stringify(error)}`)
      }
      if (!response.ok || data === undefined) {
        throw new Error(`Failed to fetch bookmarks: ${response.status}`)
      }

      for (const b of data.bookmarks) {
        if (b.content.type !== 'link') {
          continue
        }
        bookmarks.push({
          id: b.id,
          title: b.title ?? null,
          content: {
            type: b.content.type,
            title: b.content.title ?? '',
            url: b.content.url,
            htmlContent: b.content.htmlContent ?? undefined,
            description: b.content.description ?? undefined,
          },
          tags: b.tags.map(tag => ({
            name: tag.name,
            attachedBy: tag.attachedBy,
          })),
        })
      }

      cursor = data.nextCursor
      if (cursor === null || cursor === '') {
        break
      }
    }

    return bookmarks.slice(0, limit)
  }
}
