/* oxlint-disable typescript/method-signature-style -- Method signatures preserve bivariant assignability from @cloudflare/workers-types */
export interface D1ResultMeta {
  [key: string]: unknown
}

export interface D1ResultBinding<T = unknown> {
  results: T[]
  success: boolean
  meta: D1ResultMeta
}

export interface D1PreparedStatementBinding {
  bind(...values: unknown[]): D1PreparedStatementBinding
  first<T = unknown>(colName?: string): Promise<T | null>
  run<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>>
  all<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>>
  raw<T = unknown[]>(): Promise<T[]>
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatementBinding
  batch<T = unknown>(statements: D1PreparedStatementBinding[]): Promise<D1ResultBinding<T>[]>
  exec(query: string): Promise<{ count: number; duration: number }>
  dump(): Promise<ArrayBuffer>
}

export interface R2HttpMetadataBinding {
  contentType?: string
  contentDisposition?: string
  cacheControl?: string
}

export interface R2ObjectBinding {
  key: string
  size: number
  etag: string
  uploaded: Date
  httpMetadata?: R2HttpMetadataBinding
  customMetadata?: Record<string, string>
}

export interface R2ObjectBodyBinding extends R2ObjectBinding {
  body: ReadableStream
  arrayBuffer(): Promise<ArrayBuffer>
  text(): Promise<string>
}

export interface R2RangeBinding {
  offset?: number
  length?: number
  suffix?: number
}

export interface R2GetOptionsBinding {
  range?: R2RangeBinding | Headers
}

export interface R2PutOptionsBinding {
  httpMetadata?: R2HttpMetadataBinding | Headers
  customMetadata?: Record<string, string>
}

export interface R2ListOptionsBinding {
  limit?: number
  prefix?: string
  cursor?: string
}

export interface R2ObjectsBinding {
  objects: R2ObjectBinding[]
  truncated: boolean
  cursor?: string
}

export interface R2BucketBinding {
  readonly providerName?: string
  head(key: string): Promise<R2ObjectBinding | null>
  get(key: string, options?: R2GetOptionsBinding): Promise<R2ObjectBodyBinding | R2ObjectBinding | null>
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | ArrayBufferView | string | Blob | null,
    options?: R2PutOptionsBinding,
  ): Promise<R2ObjectBinding | null>
  delete(keys: string | string[]): Promise<void>
  list(options?: R2ListOptionsBinding): Promise<R2ObjectsBinding>
}

export interface QueueMessageBinding<T = unknown> {
  body: T
  delaySeconds?: number
}

export interface QueueBinding<T = unknown> {
  readonly providerName?: string
  send(body: T, options?: { delaySeconds?: number }): Promise<unknown>
  sendBatch(messages: Iterable<QueueMessageBinding<T>>): Promise<unknown>
}

export interface FetcherBinding {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>
}

export interface WorkersAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>
}

export interface VectorizeVectorBinding {
  id: string
  values: Float32Array | number[]
  namespace?: string
  metadata?: Record<string, string | number | boolean | string[]>
}

export interface VectorizeMatchBinding {
  id: string
  score: number
  metadata?: Record<string, string | number | boolean | string[]>
}

export interface VectorizeMatchesBinding {
  count: number
  matches: VectorizeMatchBinding[]
}

export interface VectorizeQueryOptionsBinding {
  topK?: number
  namespace?: string
  returnValues?: boolean
  returnMetadata?: boolean | 'none' | 'indexed' | 'all'
  filter?: Record<string, unknown>
}

export interface VectorizeMutationResultBinding {
  mutationId?: string
  ids?: string[]
  count?: number
}

export interface VectorizeIndexBinding {
  upsert(vectors: VectorizeVectorBinding[]): Promise<VectorizeMutationResultBinding>
  query(vector: Float32Array | number[], options?: VectorizeQueryOptionsBinding): Promise<VectorizeMatchesBinding>
  deleteByIds(ids: string[]): Promise<VectorizeMutationResultBinding>
  describe(): Promise<object>
}

export interface ImagesTransformerBinding {
  transform(options: {
    width?: number
    height?: number
    fit?: 'scale-down' | 'contain' | 'cover' | 'crop' | 'pad' | 'squeeze'
  }): ImagesTransformerBinding
  output(options: {
    format: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif' | 'image/gif'
    quality?: number
  }): Promise<{ response(): Response }>
}

export interface ImagesBinding {
  input(streamOrBytes: ReadableStream<Uint8Array>): ImagesTransformerBinding
}

export interface SendEmailBinding {
  send(message: unknown): Promise<unknown>
}

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** Structural equivalent of Worker Env so browser packages avoid @cloudflare/workers-types */
export interface LitekeepEnv {
  DB?: D1DatabaseBinding
  ASSETS_BUCKET?: R2BucketBinding
  QUEUE?: QueueBinding
  BROWSER?: FetcherBinding
  AI?: WorkersAiBinding
  VECTORIZE?: VectorizeIndexBinding
  IMAGES?: ImagesBinding
  EMAIL?: SendEmailBinding
  RATE_LIMITER?: RateLimiterBinding
  ASSETS?: FetcherBinding
  API_URL?: string
  PUBLIC_URL?: string
  BETTER_AUTH_SECRET?: string
  AUTH_TRUSTED_ORIGINS?: string
  DISABLE_SIGNUPS?: string
  DISABLE_PASSWORD_AUTH?: string
  EMAIL_VERIFICATION_REQUIRED?: string
  OAUTH_AUTO_REDIRECT?: string
  OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING?: string
  OAUTH_WELLKNOWN_URL?: string
  OAUTH_CLIENT_SECRET?: string
  OAUTH_CLIENT_ID?: string
  OAUTH_SCOPE?: string
  OAUTH_TOKEN_ENDPOINT_AUTH_METHOD?: string
  OAUTH_PROVIDER_NAME?: string
  OPENAI_API_KEY?: string
  OPENAI_BASE_URL?: string
  OPENAI_TIMEOUT_SEC?: string
  OPENAI_SERVICE_TIER?: string
  OPENAI_REASONING_EFFORT?: string
  OPENAI_IMAGE_REASONING_EFFORT?: string
  WORKERS_AI_TEXT_MODEL?: string
  WORKERS_AI_VISION_MODEL?: string
  WORKERS_AI_EMBEDDING_MODEL?: string
  CHAT_ENABLED?: string
  CHAT_MODEL?: string
  SEMANTIC_SEARCH_ENABLED?: string
  INFERENCE_JOB_TIMEOUT_SEC?: string
  INFERENCE_FETCH_TIMEOUT_SEC?: string
  INFERENCE_TEXT_MODEL?: string
  INFERENCE_IMAGE_MODEL?: string
  INFERENCE_LANG?: string
  INFERENCE_CONTEXT_LENGTH?: string
  INFERENCE_MAX_OUTPUT_TOKENS?: string
  INFERENCE_USE_MAX_COMPLETION_TOKENS?: string
  INFERENCE_SUPPORTS_STRUCTURED_OUTPUT?: string
  INFERENCE_OUTPUT_SCHEMA?: string
  INFERENCE_ENABLE_AUTO_TAGGING?: string
  INFERENCE_ENABLE_AUTO_SUMMARIZATION?: string
  EMBEDDING_ENABLE_AUTO_INDEXING?: string
  EMBEDDING_OPENAI_API_KEY?: string
  EMBEDDING_OPENAI_BASE_URL?: string
  EMBEDDING_TEXT_MODEL?: string
  EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE?: string
  EMBEDDING_DIMENSIONS?: string
  EMBEDDING_CONTEXT_LENGTH?: string
  EMBEDDING_JOB_TIMEOUT_SEC?: string
  OCR_LANGS?: string
  OCR_CONFIDENCE_THRESHOLD?: string
  OCR_USE_LLM?: string
  CRAWLER_HEADLESS_BROWSER?: string
  BROWSER_WEBSOCKET_URL?: string
  BROWSER_WEB_URL?: string
  BROWSER_API_KEY?: string
  BROWSER_HEADERS?: string
  LIBSQL_URL?: string
  LIBSQL_AUTH_TOKEN?: string
  TURSO_DATABASE_URL?: string
  TURSO_AUTH_TOKEN?: string
  S3_ENDPOINT?: string
  S3_BUCKET?: string
  S3_REGION?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  S3_SESSION_TOKEN?: string
  S3_FORCE_PATH_STYLE?: string
  QUEUE_HTTP_URL?: string
  QUEUE_AUTH_TOKEN?: string
  QUEUE_WEBHOOK_SECRET?: string
  QUEUE_HEADERS?: string
  QSTASH_URL?: string
  QSTASH_TOKEN?: string
  CRON_SECRET?: string
  VECTOR_STORE_URL?: string
  VECTOR_STORE_API_KEY?: string
  VECTOR_STORE_COLLECTION?: string
  IMAGES_HTTP_URL?: string
  IMAGES_AUTH_TOKEN?: string
  REDIS_REST_URL?: string
  REDIS_REST_TOKEN?: string
  UPSTASH_REDIS_REST_URL?: string
  UPSTASH_REDIS_REST_TOKEN?: string
  KV_REST_API_URL?: string
  KV_REST_API_TOKEN?: string
  BLOB_READ_WRITE_TOKEN?: string
  BLOB_STORE_ID?: string
  BLOB_ACCESS?: string
  VERCEL?: string
  VERCEL_URL?: string
  VERCEL_PROJECT_PRODUCTION_URL?: string
  VERCEL_OIDC_TOKEN?: string
  VERCEL_QUEUE_TOPIC?: string
  VERCEL_QUEUE_DISABLED?: string
  NETLIFY?: string
  NETLIFY_BLOBS_CONTEXT?: string
  NETLIFY_BLOBS_TOKEN?: string
  NETLIFY_BLOBS_SITE_ID?: string
  NETLIFY_BLOBS_STORE?: string
  NETLIFY_SITE_ID?: string
  URL?: string
  DEPLOY_PRIME_URL?: string
  CRAWLER_JOB_TIMEOUT_SEC?: string
  CRAWLER_NAVIGATE_TIMEOUT_SEC?: string
  CRAWLER_CHALLENGE_WAIT_SEC?: string
  CRAWLER_BROWSER_TIMEZONE?: string
  CRAWLER_DOWNLOAD_BANNER_IMAGE?: string
  CRAWLER_STORE_SCREENSHOT?: string
  CRAWLER_FULL_PAGE_SCREENSHOT?: string
  CRAWLER_STORE_PDF?: string
  CRAWLER_FULL_PAGE_ARCHIVE?: string
  CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB?: string
  CRAWLER_VIDEO_DOWNLOAD?: string
  CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE?: string
  CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC?: string
  CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND?: string
  CRAWLER_ENABLE_ADBLOCKER?: string
  CRAWLER_ENABLE_AUTOCONSENT?: string
  CRAWLER_PARSE_TIMEOUT_SEC?: string
  CRAWLER_SCREENSHOT_TIMEOUT_SEC?: string
  CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC?: string
  CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS?: string
  CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS?: string
  CRAWLER_PREFLIGHT_USER_AGENT?: string
  CRAWLER_ALLOWED_INTERNAL_HOSTNAMES?: string
  VIDEO_DOWNLOADER_URL?: string
  VIDEO_DOWNLOADER_TOKEN?: string
  SEARCH_JOB_TIMEOUT_SEC?: string
  SEARCH_WARM_ON_FOCUS?: string
  ASSET_PREPROCESSING_JOB_TIMEOUT_SEC?: string
  HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES?: string
  MAX_ASSET_SIZE_MB?: string
  WEBHOOK_TIMEOUT_SEC?: string
  WEBHOOK_RETRY_TIMES?: string
  MAX_WEBHOOKS_PER_USER?: string
  MAX_RSS_FEEDS_PER_USER?: string
  EMAIL_FROM?: string
  RESEND_API_KEY?: string
  EMAIL_API_URL?: string
  PROBLEM_REPORTS_EMAIL?: string
  TERMS_OF_SERVICE_URL?: string
  PRIVACY_POLICY_URL?: string
  ALLOW_SIGNIN_PAGE_INDEXING?: string
  SERVER_VERSION?: string
  CHANGELOG_VERSION?: string
  DISABLE_NEW_RELEASE_CHECK?: string
  RATE_LIMITING_ENABLED?: string
  TRUSTED_PROXIES?: string
  DEFAULT_QUOTA_BOOKMARK_LIMIT?: string
  DEFAULT_QUOTA_ASSET_SIZE_BYTES?: string
  DEFAULT_BROWSER_CRAWLING_ENABLED?: string
  FREE_QUOTA_BOOKMARK_LIMIT?: string
  FREE_QUOTA_ASSET_SIZE_BYTES?: string
  FREE_BROWSER_CRAWLING_ENABLED?: string
  DEMO_MODE?: string
  DEMO_MODE_EMAIL?: string
  DEMO_MODE_PASSWORD?: string
  READ_ONLY_MODE?: string
  LOG_LEVEL?: string
  EVENT_LOGS_ENABLED?: string
}
