import type {
  HttpVectorStoreConfig,
  LitekeepEnv,
  VectorizeIndexBinding,
  VectorizeMatchesBinding,
  VectorizeMutationResultBinding,
  VectorizeQueryOptionsBinding,
  VectorizeVectorBinding,
} from '@liteuni/litekeep-shared/config'
import { resolveVectorStoreConfig } from '@liteuni/litekeep-shared/config'
import { QdrantClient } from '@qdrant/js-client-rest'
import { validate as isUuid, v5 as uuidv5 } from 'uuid'

const pointIdNamespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

// Qdrant rejects CUID2 string IDs, so non-UUID IDs map deterministically to UUIDv5
function toQdrantPointId(id: string): string {
  return isUuid(id) ? id : uuidv5(id, pointIdNamespace)
}

function hasHttpStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === status
}

function rethrowQdrantError(error: unknown, action: string): never {
  if (typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number') {
    const detail =
      'data' in error && error.data !== undefined && error.data !== null
        ? typeof error.data === 'string'
          ? error.data
          : JSON.stringify(error.data)
        : ''
    throw new Error(`Qdrant ${action} failed (${error.status})${detail ? `: ${detail}` : ''}`, { cause: error })
  }
  throw error
}

function buildQdrantClient(config: Omit<HttpVectorStoreConfig, 'kind' | 'providerName'>): QdrantClient {
  const parsed = new URL(config.endpointUrl)
  const prefix = parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : undefined
  return new QdrantClient({
    url: `${parsed.protocol}//${parsed.hostname}`,
    // Pass null to override QdrantClient's default port 6333 when the URL omits an explicit port
    port: parsed.port ? Number(parsed.port) : null,
    prefix,
    apiKey: config.apiKey,
    checkCompatibility: false,
  })
}

export function createQdrantVectorize(
  config: Omit<HttpVectorStoreConfig, 'kind' | 'providerName'>,
): VectorizeIndexBinding {
  const client = buildQdrantClient(config)
  const { collection } = config

  const initializeCollection = async (vectorSize: number): Promise<void> => {
    try {
      await client.createCollection(collection, {
        vectors: { size: vectorSize, distance: 'Cosine' },
      })
    } catch (error) {
      if (!hasHttpStatus(error, 409)) {
        rethrowQdrantError(error, 'create collection')
      }
    }
    try {
      await client.createPayloadIndex(collection, {
        wait: true,
        field_name: '_namespace',
        field_schema: 'keyword',
      })
    } catch (error) {
      if (!hasHttpStatus(error, 409)) {
        rethrowQdrantError(error, 'create namespace index')
      }
    }
  }

  return {
    async upsert(vectors: VectorizeVectorBinding[]): Promise<VectorizeMutationResultBinding> {
      if (vectors.length === 0) {
        return { count: 0 }
      }
      const points = vectors.map(vector => ({
        id: toQdrantPointId(vector.id),
        vector: Array.from(vector.values),
        payload: {
          ...vector.metadata,
          _id: vector.id,
          ...(vector.namespace !== undefined ? { _namespace: vector.namespace } : {}),
        },
      }))

      try {
        await client.upsert(collection, { wait: true, points })
      } catch (error) {
        if (!hasHttpStatus(error, 404)) {
          rethrowQdrantError(error, 'upsert')
        }
        await initializeCollection(points[0].vector.length)
        await client.upsert(collection, { wait: true, points }).catch(retryError => {
          rethrowQdrantError(retryError, 'upsert')
        })
      }
      return { count: points.length }
    },

    async query(
      vector: Float32Array | number[],
      options?: VectorizeQueryOptionsBinding,
    ): Promise<VectorizeMatchesBinding> {
      try {
        const result = await client.query(collection, {
          query: Array.from(vector),
          limit: options?.topK ?? 20,
          with_payload: true,
          with_vector: false,
          ...(options?.namespace !== undefined && options.namespace !== ''
            ? { filter: { must: [{ key: '_namespace', match: { value: options.namespace } }] } }
            : {}),
        })
        const matches = result.points.map(point => ({
          id: typeof point.payload?._id === 'string' ? point.payload._id : String(point.id),
          score: point.score,
        }))
        return { count: matches.length, matches }
      } catch (error) {
        if (hasHttpStatus(error, 404)) {
          return { count: 0, matches: [] }
        }
        rethrowQdrantError(error, 'query')
      }
    },

    async deleteByIds(ids: string[]): Promise<VectorizeMutationResultBinding> {
      if (ids.length === 0) {
        return { count: 0 }
      }
      try {
        await client.delete(collection, { wait: true, points: ids.map(toQdrantPointId) })
        return { count: ids.length }
      } catch (error) {
        if (hasHttpStatus(error, 404)) {
          return { count: 0 }
        }
        rethrowQdrantError(error, 'delete')
      }
    },

    async describe(): Promise<object> {
      return client.getCollections().catch(error => {
        rethrowQdrantError(error, 'describe')
      })
    },
  }
}

export function resolveVectorize(env: LitekeepEnv): VectorizeIndexBinding | null {
  const config = resolveVectorStoreConfig(env)
  if (!config) {
    return null
  }
  if (config.kind === 'cloudflare-vectorize') {
    return config.binding
  }
  return createQdrantVectorize(config)
}
