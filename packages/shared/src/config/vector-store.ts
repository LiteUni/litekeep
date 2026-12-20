import { z } from 'zod'

export const zBookmarkVectorDocument = z.object({
  id: z.string(),
  userId: z.string(),
  vector: z.array(z.number()),
})

export type BookmarkVectorDocument = z.infer<typeof zBookmarkVectorDocument>

export type VectorFilterableAttributes = 'id'
export type VectorFilterQuery =
  | {
      type: 'eq'
      field: VectorFilterableAttributes
      value: string
    }
  | {
      type: 'in'
      field: VectorFilterableAttributes
      values: string[]
    }

export interface VectorSearchResult {
  id: string
  score: number
}

export interface VectorSearchOptions {
  userId: string
  vector: number[]
  filter?: VectorFilterQuery[]
  limit?: number
  rankingScoreThreshold?: number
}

export interface VectorSimilarSearchOptions {
  userId: string
  id: string
  filter?: VectorFilterQuery[]
  limit?: number
}

export interface VectorSearchResponse {
  hits: VectorSearchResult[]
  processingTimeMs: number
}

export interface DeleteVectorsOptions {
  userId?: string
}

export interface VectorStoreClient {
  addVectors: (documents: BookmarkVectorDocument[]) => Promise<void>
  deleteVectors: (ids: string[], options?: DeleteVectorsOptions) => Promise<void>
  deleteUserVectors: (userId: string) => Promise<void>
  search: (options: VectorSearchOptions) => Promise<VectorSearchResponse>
  findSimilar: (options: VectorSimilarSearchOptions) => Promise<VectorSearchResponse>
  clearIndex: () => Promise<void>
  getHealth: () => Promise<boolean>
}
