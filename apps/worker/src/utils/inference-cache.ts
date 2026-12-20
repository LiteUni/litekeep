import type { InferenceResponse } from '@liteuni/litekeep-shared/inference'
import logger from '@liteuni/litekeep-shared/logger'

export function logInferenceCacheStats(scope: string, bookmarkId: string, response: InferenceResponse): void {
  const promptTokens = response.promptTokens ?? 0
  const cachedTokens = response.cachedTokens ?? 0
  const hitRatePct = promptTokens > 0 ? ((cachedTokens / promptTokens) * 100).toFixed(1) : '0.0'
  logger.info(
    `[inference-cache] ${scope} bookmark=${bookmarkId} promptTokens=${promptTokens} cachedTokens=${cachedTokens} hitRate=${hitRatePct}%`,
  )
}
