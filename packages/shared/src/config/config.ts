import type { BrowserProviderConfig, CdpFetchTarget } from './browser'
import type {
  D1DatabaseBinding,
  D1PreparedStatementBinding,
  D1ResultBinding,
  D1ResultMeta,
  FetcherBinding,
  ImagesBinding,
  ImagesTransformerBinding,
  LitekeepEnv,
  QueueBinding,
  QueueMessageBinding,
  R2BucketBinding,
  R2GetOptionsBinding,
  R2HttpMetadataBinding,
  R2ListOptionsBinding,
  R2ObjectBinding,
  R2ObjectBodyBinding,
  R2ObjectsBinding,
  R2PutOptionsBinding,
  R2RangeBinding,
  RateLimiterBinding,
  SendEmailBinding,
  VectorizeIndexBinding,
  VectorizeMatchBinding,
  VectorizeMatchesBinding,
  VectorizeMutationResultBinding,
  VectorizeQueryOptionsBinding,
  VectorizeVectorBinding,
  WorkersAiBinding,
} from './env'
import type {
  DatabaseProviderConfig,
  HttpImagesConfig,
  HttpQueueConfig,
  HttpRateLimiterConfig,
  HttpVectorStoreConfig,
  ImagesProviderConfig,
  QueueProviderConfig,
  RateLimiterProviderConfig,
  S3StorageConfig,
  StorageProviderConfig,
  VectorStoreProviderConfig,
} from './providers'
import { z } from 'zod'
import sharedPackageJson from '../../package.json' with { type: 'json' }
import {
  browserEnvShape,
  detectCdpProviderName,
  discoverCdpWebSocketTarget,
  isBrowserConfigured,
  prepareCdpFetchTarget,
  resolveBrowserConfig,
} from './browser'
import {
  isDatabaseConfigured,
  isImagesConfigured,
  isLibsqlConfigured,
  isQueueConfigured,
  isRateLimiterConfigured,
  isStorageConfigured,
  isVectorStoreConfigured,
  providersEnvShape,
  resolveDatabaseConfig,
  resolveImagesConfig,
  resolveLibsqlEndpoint,
  resolveQueueConfig,
  resolveRateLimiterConfig,
  resolveStorageConfig,
  resolveVectorStoreConfig,
} from './providers'

export type {
  D1DatabaseBinding,
  D1PreparedStatementBinding,
  D1ResultBinding,
  D1ResultMeta,
  FetcherBinding,
  ImagesBinding,
  ImagesTransformerBinding,
  LitekeepEnv,
  QueueBinding,
  QueueMessageBinding,
  R2BucketBinding,
  R2GetOptionsBinding,
  R2HttpMetadataBinding,
  R2ListOptionsBinding,
  R2ObjectBinding,
  R2ObjectBodyBinding,
  R2ObjectsBinding,
  R2PutOptionsBinding,
  R2RangeBinding,
  RateLimiterBinding,
  SendEmailBinding,
  VectorizeIndexBinding,
  VectorizeMatchBinding,
  VectorizeMatchesBinding,
  VectorizeMutationResultBinding,
  VectorizeQueryOptionsBinding,
  VectorizeVectorBinding,
  WorkersAiBinding,
}

export {
  detectCdpProviderName,
  discoverCdpWebSocketTarget,
  isBrowserConfigured,
  isDatabaseConfigured,
  isImagesConfigured,
  isLibsqlConfigured,
  isQueueConfigured,
  isRateLimiterConfigured,
  isStorageConfigured,
  isVectorStoreConfigured,
  prepareCdpFetchTarget,
  resolveBrowserConfig,
  resolveDatabaseConfig,
  resolveImagesConfig,
  resolveLibsqlEndpoint,
  resolveQueueConfig,
  resolveRateLimiterConfig,
  resolveStorageConfig,
  resolveVectorStoreConfig,
  type BrowserProviderConfig,
  type CdpFetchTarget,
  type DatabaseProviderConfig,
  type HttpImagesConfig,
  type HttpQueueConfig,
  type HttpRateLimiterConfig,
  type HttpVectorStoreConfig,
  type ImagesProviderConfig,
  type QueueProviderConfig,
  type RateLimiterProviderConfig,
  type S3StorageConfig,
  type StorageProviderConfig,
  type VectorStoreProviderConfig,
}

function hasText(value: string | undefined): value is string {
  return value !== undefined && value !== ''
}

function stringBool(defaultValue: string) {
  return z
    .string()
    .prefault(defaultValue)
    .refine(s => s === 'true' || s === 'false')
    .transform(s => s === 'true')
}

function optionalStringBool() {
  return z
    .string()
    .refine(s => s === 'true' || s === 'false')
    .transform(s => s === 'true')
    .optional()
}

const envSchema = z.object({
  API_URL: z.string().url().default('http://localhost:8787'),
  PUBLIC_URL: z.string().url().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  AUTH_TRUSTED_ORIGINS: z
    .string()
    .default('*')
    .transform(val =>
      val
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean),
    ),
  DISABLE_SIGNUPS: stringBool('false'),
  DISABLE_PASSWORD_AUTH: stringBool('false'),
  OAUTH_AUTO_REDIRECT: stringBool('false'),
  OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING: stringBool('false'),
  OAUTH_WELLKNOWN_URL: z.string().url().optional(),
  OAUTH_CLIENT_SECRET: z.string().optional(),
  OAUTH_CLIENT_ID: z.string().optional(),
  OAUTH_SCOPE: z.string().default('openid email profile'),
  OAUTH_TOKEN_ENDPOINT_AUTH_METHOD: z
    .enum(['client_secret_basic', 'client_secret_post'])
    .default('client_secret_basic'),
  OAUTH_PROVIDER_NAME: z.string().default('Custom Provider'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_TIMEOUT_SEC: z.coerce.number().positive().optional(),
  OPENAI_SERVICE_TIER: z.enum(['auto', 'default', 'flex']).optional(),
  OPENAI_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
  OPENAI_IMAGE_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
  WORKERS_AI_TEXT_MODEL: z.string().default('@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
  WORKERS_AI_VISION_MODEL: z.string().default('@cf/meta/llama-3.2-11b-vision-instruct'),
  WORKERS_AI_EMBEDDING_MODEL: z.string().default('@cf/baai/bge-base-en-v1.5'),
  CHAT_ENABLED: stringBool('false'),
  CHAT_MODEL: z.string().optional(),
  SEMANTIC_SEARCH_ENABLED: stringBool('true'),
  INFERENCE_JOB_TIMEOUT_SEC: z.coerce.number().default(30),
  INFERENCE_FETCH_TIMEOUT_SEC: z.coerce.number().default(300),
  INFERENCE_TEXT_MODEL: z.string().default('gpt-6-luna'),
  INFERENCE_IMAGE_MODEL: z.string().default('gpt-4o-mini'),
  EMBEDDING_ENABLE_AUTO_INDEXING: optionalStringBool(),
  EMBEDDING_OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_OPENAI_BASE_URL: z.string().url().optional(),
  EMBEDDING_TEXT_MODEL: z.string().optional(),
  EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE: z.coerce.number().int().positive().optional(),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().optional(),
  EMBEDDING_CONTEXT_LENGTH: z.coerce.number().int().positive().default(8000),
  EMBEDDING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  INFERENCE_CONTEXT_LENGTH: z.coerce.number().default(2048),
  INFERENCE_MAX_OUTPUT_TOKENS: z.coerce.number().default(2048),
  INFERENCE_USE_MAX_COMPLETION_TOKENS: optionalStringBool(),
  INFERENCE_SUPPORTS_STRUCTURED_OUTPUT: optionalStringBool(),
  INFERENCE_OUTPUT_SCHEMA: z.enum(['structured', 'json', 'plain']).default('structured'),
  INFERENCE_ENABLE_AUTO_TAGGING: stringBool('true'),
  INFERENCE_ENABLE_AUTO_SUMMARIZATION: stringBool('false'),
  OCR_LANGS: z
    .string()
    .prefault('eng')
    .transform(val => val.split(',')),
  OCR_CONFIDENCE_THRESHOLD: z.coerce.number().default(50),
  OCR_USE_LLM: stringBool('false'),
  ...browserEnvShape,
  ...providersEnvShape,
  CRAWLER_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_NAVIGATE_TIMEOUT_SEC: z.coerce.number().default(30),
  CRAWLER_CHALLENGE_WAIT_SEC: z.coerce.number().default(15),
  CRAWLER_BROWSER_TIMEZONE: z
    .string()
    .refine(
      tz => {
        try {
          Intl.DateTimeFormat('en-US', { timeZone: tz })
          return true
        } catch {
          return false
        }
      },
      { message: 'must be a valid IANA timezone (e.g. America/New_York)' },
    )
    .optional(),
  SEARCH_JOB_TIMEOUT_SEC: z.coerce.number().default(30),
  SEARCH_WARM_ON_FOCUS: stringBool('false'),
  ASSET_PREPROCESSING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_DOWNLOAD_BANNER_IMAGE: stringBool('true'),
  CRAWLER_STORE_SCREENSHOT: stringBool('true'),
  CRAWLER_FULL_PAGE_SCREENSHOT: stringBool('false'),
  CRAWLER_STORE_PDF: stringBool('false'),
  CRAWLER_FULL_PAGE_ARCHIVE: stringBool('false'),
  CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB: z.coerce.number().default(0),
  CRAWLER_VIDEO_DOWNLOAD: stringBool('false'),
  CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE: z.coerce.number().default(50),
  CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC: z.coerce.number().default(10 * 60),
  CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND: optionalStringBool(),
  VIDEO_DOWNLOADER_URL: z.string().url().optional(),
  VIDEO_DOWNLOADER_TOKEN: z.string().optional(),
  CRAWLER_ENABLE_ADBLOCKER: stringBool('true'),
  CRAWLER_ENABLE_AUTOCONSENT: stringBool('true'),
  CRAWLER_PARSE_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_SCREENSHOT_TIMEOUT_SEC: z.coerce.number().default(5),
  CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC: z.coerce.number().default(1),
  CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().min(1).optional(),
  CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().min(1).optional(),
  CRAWLER_PREFLIGHT_USER_AGENT: z.string().optional(),
  CRAWLER_ALLOWED_INTERNAL_HOSTNAMES: z
    .string()
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(Boolean),
    )
    .optional(),
  LOG_LEVEL: z.string().default('debug'),
  DEMO_MODE: stringBool('false'),
  DEMO_MODE_EMAIL: z.string().optional(),
  DEMO_MODE_PASSWORD: z.string().optional(),
  READ_ONLY_MODE: stringBool('false'),
  MAX_ASSET_SIZE_MB: z.coerce.number().default(50),
  HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES: z.coerce.number().default(5 * 1024),
  INFERENCE_LANG: z.string().default('english'),
  WEBHOOK_TIMEOUT_SEC: z.coerce.number().default(5),
  WEBHOOK_RETRY_TIMES: z.coerce.number().int().min(0).default(3),
  MAX_RSS_FEEDS_PER_USER: z.coerce.number().default(1000),
  MAX_WEBHOOKS_PER_USER: z.coerce.number().default(100),
  TERMS_OF_SERVICE_URL: z.string().url().optional(),
  PRIVACY_POLICY_URL: z.string().url().optional(),
  ALLOW_SIGNIN_PAGE_INDEXING: stringBool('false'),
  SERVER_VERSION: z.string().optional(),
  CHANGELOG_VERSION: z.string().optional(),
  DISABLE_NEW_RELEASE_CHECK: stringBool('false'),
  EMAIL_FROM: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_API_URL: z.string().url().optional(),
  PROBLEM_REPORTS_EMAIL: z.string().email().optional(),
  EMAIL_VERIFICATION_REQUIRED: stringBool('false'),
  RATE_LIMITING_ENABLED: stringBool('false'),
  TRUSTED_PROXIES: z
    .string()
    .default('none')
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(z.union([z.literal('private'), z.literal('none'), z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]), {
        error: 'TRUSTED_PROXIES must be a comma-separated list of IPs, CIDR ranges, "private" or "none"',
      }),
    ),
  DEFAULT_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  DEFAULT_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  DEFAULT_BROWSER_CRAWLING_ENABLED: optionalStringBool(),
  FREE_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  FREE_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  FREE_BROWSER_CRAWLING_ENABLED: optionalStringBool(),
  EVENT_LOGS_ENABLED: stringBool('false'),
})

function buildServerConfigObject(val: z.infer<typeof envSchema>, envBindings: { hasAi: boolean; hasEmail: boolean }) {
  const publicUrl = (val.PUBLIC_URL ?? 'http://localhost:8787').replace(/\/+$/, '')
  const usesDefaultOpenAIEndpoint = !hasText(val.OPENAI_BASE_URL)
  const hasHttpEmail = hasText(val.RESEND_API_KEY) || hasText(val.EMAIL_API_URL)
  const emailConfigured = envBindings.hasEmail || hasHttpEmail
  const inferenceConfigured = hasText(val.OPENAI_API_KEY) || envBindings.hasAi
  const hasOpenAiEmbeddingConfig =
    hasText(val.EMBEDDING_OPENAI_API_KEY) ||
    hasText(val.EMBEDDING_OPENAI_BASE_URL) ||
    (hasText(val.OPENAI_API_KEY) && (!hasText(val.OPENAI_BASE_URL) || hasText(val.EMBEDDING_TEXT_MODEL)))
  const embeddingConfigured = hasOpenAiEmbeddingConfig || envBindings.hasAi
  const embeddingDimensions = val.EMBEDDING_DIMENSIONS ?? (!hasOpenAiEmbeddingConfig && envBindings.hasAi ? 768 : 1536)

  return {
    apiUrl: val.API_URL,
    publicUrl,
    publicApiUrl: `${publicUrl}/api`,
    signingSecret: () => {
      if (!hasText(val.BETTER_AUTH_SECRET)) {
        throw new Error('BETTER_AUTH_SECRET is not set')
      }
      return val.BETTER_AUTH_SECRET
    },
    auth: {
      disableSignups: val.DISABLE_SIGNUPS,
      disablePasswordAuth: val.DISABLE_PASSWORD_AUTH,
      emailVerificationRequired: val.EMAIL_VERIFICATION_REQUIRED,
      trustedOrigins: val.AUTH_TRUSTED_ORIGINS,
      oauth: {
        autoRedirect: val.OAUTH_AUTO_REDIRECT,
        allowDangerousEmailAccountLinking: val.OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING,
        wellKnownUrl: val.OAUTH_WELLKNOWN_URL,
        clientSecret: val.OAUTH_CLIENT_SECRET,
        clientId: val.OAUTH_CLIENT_ID,
        scope: val.OAUTH_SCOPE,
        tokenEndpointAuthMethod: val.OAUTH_TOKEN_ENDPOINT_AUTH_METHOD,
        name: val.OAUTH_PROVIDER_NAME,
      },
    },
    email: {
      isConfigured: emailConfigured,
      from: val.EMAIL_FROM,
      resendApiKey: val.RESEND_API_KEY,
      apiUrl: val.EMAIL_API_URL,
    },
    problemReports: {
      enabled: hasText(val.PROBLEM_REPORTS_EMAIL),
      email: val.PROBLEM_REPORTS_EMAIL,
    },
    inference: {
      isConfigured: inferenceConfigured,
      jobTimeoutSec: val.INFERENCE_JOB_TIMEOUT_SEC,
      fetchTimeoutSec: val.INFERENCE_FETCH_TIMEOUT_SEC,
      openAIApiKey: val.OPENAI_API_KEY,
      openAIBaseUrl: val.OPENAI_BASE_URL,
      openAITimeoutSec: val.OPENAI_TIMEOUT_SEC,
      openAIServiceTier: val.OPENAI_SERVICE_TIER,
      openAIReasoningEffort: val.OPENAI_REASONING_EFFORT,
      openAIImageReasoningEffort: val.OPENAI_IMAGE_REASONING_EFFORT,
      workersAiTextModel: val.WORKERS_AI_TEXT_MODEL,
      workersAiVisionModel: val.WORKERS_AI_VISION_MODEL,
      workersAiEmbeddingModel: val.WORKERS_AI_EMBEDDING_MODEL,
      chatModel: val.CHAT_MODEL ?? val.INFERENCE_TEXT_MODEL,
      textModel: val.INFERENCE_TEXT_MODEL,
      imageModel: val.INFERENCE_IMAGE_MODEL,
      inferredTagLang: val.INFERENCE_LANG,
      contextLength: val.INFERENCE_CONTEXT_LENGTH,
      maxOutputTokens: val.INFERENCE_MAX_OUTPUT_TOKENS,
      // Newer OpenAI models require max_completion_tokens instead of max_tokens
      useMaxCompletionTokens:
        val.INFERENCE_USE_MAX_COMPLETION_TOKENS ?? (usesDefaultOpenAIEndpoint && hasText(val.OPENAI_API_KEY)),
      outputSchema:
        val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT !== undefined
          ? val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT
            ? ('structured' as const)
            : ('plain' as const)
          : val.INFERENCE_OUTPUT_SCHEMA,
      enableAutoTagging: val.INFERENCE_ENABLE_AUTO_TAGGING,
      enableAutoSummarization: val.INFERENCE_ENABLE_AUTO_SUMMARIZATION,
    },
    chat: {
      enabled: val.CHAT_ENABLED,
    },
    experimentalFeatures: {
      semanticSearch: val.SEMANTIC_SEARCH_ENABLED,
    },
    embedding: {
      isConfigured: embeddingConfigured,
      hasOpenAiConfig: hasOpenAiEmbeddingConfig,
      enableAutoIndexing:
        val.EMBEDDING_ENABLE_AUTO_INDEXING ??
        (envBindings.hasAi || (usesDefaultOpenAIEndpoint && hasText(val.OPENAI_API_KEY))),
      openAIApiKey: val.EMBEDDING_OPENAI_API_KEY,
      openAIBaseUrl: val.EMBEDDING_OPENAI_BASE_URL,
      textModel: val.EMBEDDING_TEXT_MODEL ?? 'text-embedding-3-small',
      textModelDimensionOverride: val.EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE,
      dimensions: embeddingDimensions,
      contextLength: val.EMBEDDING_CONTEXT_LENGTH,
      jobTimeoutSec: val.EMBEDDING_JOB_TIMEOUT_SEC,
    },
    crawler: {
      headlessBrowser: val.CRAWLER_HEADLESS_BROWSER,
      browserWebsocketUrl: val.BROWSER_WEBSOCKET_URL,
      browserWebUrl: val.BROWSER_WEB_URL,
      browserApiKey: val.BROWSER_API_KEY,
      browserHeaders: val.BROWSER_HEADERS,
      jobTimeoutSec: val.CRAWLER_JOB_TIMEOUT_SEC,
      navigateTimeoutSec: val.CRAWLER_NAVIGATE_TIMEOUT_SEC,
      challengeWaitSec: val.CRAWLER_CHALLENGE_WAIT_SEC,
      browserTimezone: val.CRAWLER_BROWSER_TIMEZONE,
      downloadBannerImage: val.CRAWLER_DOWNLOAD_BANNER_IMAGE,
      storeScreenshot: val.CRAWLER_STORE_SCREENSHOT,
      fullPageScreenshot: val.CRAWLER_FULL_PAGE_SCREENSHOT,
      storePdf: val.CRAWLER_STORE_PDF,
      fullPageArchive: val.CRAWLER_FULL_PAGE_ARCHIVE,
      fullPageArchiveMaxSizeMb: val.CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB,
      downloadVideo: val.CRAWLER_VIDEO_DOWNLOAD,
      maxVideoDownloadSize: val.CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE,
      downloadVideoTimeout: val.CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC,
      downloadVideoOnDemand: val.CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND ?? val.CRAWLER_VIDEO_DOWNLOAD,
      videoDownloaderUrl: val.VIDEO_DOWNLOADER_URL,
      videoDownloaderToken: val.VIDEO_DOWNLOADER_TOKEN,
      enableAdblocker: val.CRAWLER_ENABLE_ADBLOCKER,
      enableAutoconsent: val.CRAWLER_ENABLE_AUTOCONSENT,
      parseTimeoutSec: val.CRAWLER_PARSE_TIMEOUT_SEC,
      screenshotTimeoutSec: val.CRAWLER_SCREENSHOT_TIMEOUT_SEC,
      htmlContentSizeThreshold: val.HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES,
      ipValidation: {
        dnsResolverTimeoutSec: val.CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC,
      },
      domainRatelimiting:
        val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS !== undefined &&
        val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS !== undefined
          ? {
              windowMs: val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS,
              maxRequests: val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS,
            }
          : null,
      preflightUserAgent: val.CRAWLER_PREFLIGHT_USER_AGENT,
    },
    ocr: {
      langs: val.OCR_LANGS,
      confidenceThreshold: val.OCR_CONFIDENCE_THRESHOLD,
      useLLM: val.OCR_USE_LLM,
    },
    search: {
      jobTimeoutSec: val.SEARCH_JOB_TIMEOUT_SEC,
      warmOnFocus: val.SEARCH_WARM_ON_FOCUS,
    },
    assetPreprocessing: {
      jobTimeoutSec: val.ASSET_PREPROCESSING_JOB_TIMEOUT_SEC,
    },
    logLevel: val.LOG_LEVEL,
    demoMode: val.DEMO_MODE
      ? {
          email: val.DEMO_MODE_EMAIL,
          password: val.DEMO_MODE_PASSWORD,
        }
      : undefined,
    readOnlyMode: val.READ_ONLY_MODE,
    maxAssetSizeMb: val.MAX_ASSET_SIZE_MB,
    legal: {
      termsOfServiceUrl: val.TERMS_OF_SERVICE_URL,
      privacyPolicyUrl: val.PRIVACY_POLICY_URL,
    },
    allowSigninPageIndexing: val.ALLOW_SIGNIN_PAGE_INDEXING,
    serverVersion: hasText(val.SERVER_VERSION) ? val.SERVER_VERSION : sharedPackageJson.version,
    changelogVersion: val.CHANGELOG_VERSION,
    disableNewReleaseCheck: val.DISABLE_NEW_RELEASE_CHECK,
    webhook: {
      timeoutSec: val.WEBHOOK_TIMEOUT_SEC,
      retryTimes: val.WEBHOOK_RETRY_TIMES,
      maxWebhooksPerUser: val.MAX_WEBHOOKS_PER_USER,
    },
    feeds: {
      maxRssFeedsPerUser: val.MAX_RSS_FEEDS_PER_USER,
    },
    allowedInternalHostnames: val.CRAWLER_ALLOWED_INTERNAL_HOSTNAMES,
    rateLimiting: {
      enabled: val.RATE_LIMITING_ENABLED,
    },
    trustedProxies: val.TRUSTED_PROXIES,
    quotas: {
      default: {
        bookmarkLimit: val.DEFAULT_QUOTA_BOOKMARK_LIMIT ?? val.FREE_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.DEFAULT_QUOTA_ASSET_SIZE_BYTES ?? val.FREE_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.DEFAULT_BROWSER_CRAWLING_ENABLED ?? val.FREE_BROWSER_CRAWLING_ENABLED ?? null,
      },
    },
    eventLogs: {
      enabled: val.EVENT_LOGS_ENABLED,
    },
  }
}

export type ServerConfig = ReturnType<typeof buildServerConfigObject>

function getConstraintFailure(
  obj: ServerConfig,
  checkEmailBinding: boolean,
): { message: string; path?: string[] } | undefined {
  if (checkEmailBinding && obj.auth.emailVerificationRequired && !obj.email.isConfigured) {
    return {
      message: 'To enable email verification, bind EMAIL or set RESEND_API_KEY / EMAIL_API_URL',
    }
  }
  if (checkEmailBinding && obj.problemReports.enabled && !obj.email.isConfigured) {
    return {
      message: 'To enable problem reports (PROBLEM_REPORTS_EMAIL), bind EMAIL or set RESEND_API_KEY / EMAIL_API_URL',
    }
  }
  if (
    obj.embedding.textModelDimensionOverride !== undefined &&
    obj.embedding.textModelDimensionOverride !== obj.embedding.dimensions
  ) {
    return {
      message: 'EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE must match EMBEDDING_DIMENSIONS',
      path: ['EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE'],
    }
  }
  return undefined
}

function getProcessEnv(): Record<string, unknown> {
  const processObj = Reflect.get(globalThis, 'process') as { env?: Record<string, unknown> } | undefined
  return processObj?.env ?? {}
}

export function parseServerConfig(env?: LitekeepEnv | Record<string, unknown>): Readonly<ServerConfig> {
  const source = (env ?? getProcessEnv()) as Record<string, unknown>
  const parsed = envSchema.parse(source)
  const config = buildServerConfigObject(parsed, {
    hasAi: source.AI !== undefined && source.AI !== null,
    hasEmail: source.EMAIL !== undefined && source.EMAIL !== null,
  })
  const failure = getConstraintFailure(config, env !== undefined)
  if (failure !== undefined) {
    throw new Error(failure.message)
  }
  return config
}

const defaultServerConfig: Readonly<ServerConfig> = parseServerConfig()

export function getServerConfig(env?: LitekeepEnv | Record<string, unknown>): Readonly<ServerConfig> {
  return env !== undefined ? parseServerConfig(env) : defaultServerConfig
}

/** Explicitly pick public values so server secrets never leak to clients */
export function buildClientConfig(config: Readonly<ServerConfig>) {
  return {
    publicUrl: config.publicUrl,
    publicApiUrl: config.publicApiUrl,
    demoMode: config.demoMode,
    auth: {
      disableSignups: config.auth.disableSignups,
      disablePasswordAuth: config.auth.disablePasswordAuth,
      oauthAutoRedirect: config.auth.oauth.autoRedirect,
    },
    inference: {
      isConfigured: config.inference.isConfigured,
      inferredTagLang: config.inference.inferredTagLang,
      enableAutoTagging: config.inference.enableAutoTagging,
      enableAutoSummarization: config.inference.enableAutoSummarization,
    },
    chat: {
      enabled: config.chat.enabled,
    },
    search: {
      semanticSearchEnabled:
        config.experimentalFeatures.semanticSearch &&
        config.embedding.enableAutoIndexing &&
        config.embedding.isConfigured,
      warmOnFocus: config.search.warmOnFocus,
    },
    crawler: {
      videoDownloadOnDemand: config.crawler.downloadVideoOnDemand,
    },
    legal: {
      termsOfServiceUrl: config.legal.termsOfServiceUrl,
      privacyPolicyUrl: config.legal.privacyPolicyUrl,
    },
    problemReports: {
      enabled: config.problemReports.enabled,
    },
    serverVersion: config.serverVersion,
    disableNewReleaseCheck: config.disableNewReleaseCheck,
  }
}

export type ClientConfig = ReturnType<typeof buildClientConfig>

export const clientConfig: ClientConfig = buildClientConfig(defaultServerConfig)

export default defaultServerConfig
