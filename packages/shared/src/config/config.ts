import crypto from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { z } from 'zod'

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

const allEnv = z.object({
  BACKEND_PORT: z.coerce.number().optional(),
  PORT: z.coerce.number().default(3000),
  WORKERS_HOST: z.string().default('127.0.0.1'),
  WORKERS_PORT: z.coerce.number().default(0),
  WORKERS_ENABLED_WORKERS: z
    .string()
    .prefault('')
    .transform(val =>
      val
        .split(',')
        .map(w => w.trim())
        .filter(w => w),
    ),
  WORKERS_DISABLED_WORKERS: z
    .string()
    .prefault('')
    .transform(val =>
      val
        .split(',')
        .map(w => w.trim())
        .filter(w => w),
    ),
  API_URL: z.string().url().default('http://localhost:3000'),
  PUBLIC_URL: z.string().url().optional(),
  NEXTAUTH_URL: z.string().url().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  NEXTAUTH_SECRET: z.string().optional(),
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
  OPENAI_PROXY_URL: z.string().url().optional(),
  OPENAI_TIMEOUT_SEC: z.coerce.number().positive().optional(),
  OPENAI_SERVICE_TIER: z.enum(['auto', 'default', 'flex']).optional(),
  OPENAI_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
  OPENAI_IMAGE_REASONING_EFFORT: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
  OLLAMA_BASE_URL: z.string().url().optional(),
  OLLAMA_KEEP_ALIVE: z.string().optional(),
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
  EMBEDDING_TEXT_MODEL: z.string().default('text-embedding-3-small'),
  EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE: z.coerce.number().int().positive().optional(),
  EMBEDDING_DIMENSIONS: z.coerce.number().default(1536),
  EMBEDDING_CONTEXT_LENGTH: z.coerce.number().int().positive().default(8000),
  EMBEDDING_NUM_WORKERS: z.coerce.number().default(1),
  EMBEDDING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  INFERENCE_CONTEXT_LENGTH: z.coerce.number().default(2048),
  INFERENCE_MAX_OUTPUT_TOKENS: z.coerce.number().default(2048),
  INFERENCE_USE_MAX_COMPLETION_TOKENS: optionalStringBool(),
  INFERENCE_SUPPORTS_STRUCTURED_OUTPUT: optionalStringBool(),
  INFERENCE_OUTPUT_SCHEMA: z.enum(['structured', 'json', 'plain']).default('structured'),
  INFERENCE_ENABLE_AUTO_TAGGING: stringBool('true'),
  INFERENCE_ENABLE_AUTO_SUMMARIZATION: stringBool('false'),
  OCR_CACHE_DIR: z.string().optional(),
  OCR_LANGS: z
    .string()
    .prefault('eng')
    .transform(val => val.split(',')),
  OCR_CONFIDENCE_THRESHOLD: z.coerce.number().default(50),
  OCR_USE_LLM: stringBool('false'),
  CRAWLER_HEADLESS_BROWSER: stringBool('true'),
  BROWSER_WEB_URL: z.string().optional(),
  BROWSER_WEBSOCKET_URL: z.string().optional(),
  BROWSER_CONNECT_ONDEMAND: stringBool('false'),
  BROWSER_COOKIE_PATH: z.string().optional(),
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
  CRAWLER_NUM_WORKERS: z.coerce.number().default(1),
  INFERENCE_NUM_WORKERS: z.coerce.number().default(1),
  SEARCH_NUM_WORKERS: z.coerce.number().default(50),
  SEARCH_JOB_TIMEOUT_SEC: z.coerce.number().default(30),
  SEARCH_WARM_ON_FOCUS: stringBool('false'),
  WEBHOOK_NUM_WORKERS: z.coerce.number().default(1),
  ASSET_PREPROCESSING_NUM_WORKERS: z.coerce.number().default(1),
  ASSET_PREPROCESSING_JOB_TIMEOUT_SEC: z.coerce.number().default(60),
  ASSET_PREPROCESSING_PDF_PARSER_MEM_LIMIT_MB: z.coerce.number().default(1024),
  RULE_ENGINE_NUM_WORKERS: z.coerce.number().default(1),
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
  CRAWLER_ENABLE_ADBLOCKER: stringBool('true'),
  CRAWLER_ENABLE_AUTOCONSENT: stringBool('true'),
  CRAWLER_YTDLP_ARGS: z
    .string()
    .prefault('')
    .transform(t => t.split('%%').filter(a => a)),
  CRAWLER_MONOLITH_TIMEOUT_SEC: z.coerce.number().default(5),
  CRAWLER_MONOLITH_ARGS: z
    .string()
    .prefault('')
    .transform(t => t.split('%%').filter(a => a)),
  CRAWLER_PARSER_MEM_LIMIT_MB: z.coerce.number().default(512),
  CRAWLER_PARSE_TIMEOUT_SEC: z.coerce.number().default(60),
  CRAWLER_SCREENSHOT_TIMEOUT_SEC: z.coerce.number().default(5),
  CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC: z.coerce.number().default(1),
  CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().min(1).optional(),
  CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().min(1).optional(),
  CRAWLER_PREFLIGHT_USER_AGENT: z.string().optional(),
  SANDBOX_REMOTE_SERVER_ENABLED: stringBool('false'),
  SANDBOX_REMOTE_URL: z.string().url().optional(),
  SANDBOX_REMOTE_TOKEN: z
    .string()
    .regex(
      /^[\w.~+/-]+=*$/,
      'SANDBOX_REMOTE_TOKEN can only contain letters, digits and . _ ~ + / - (optionally followed by =)',
    )
    .optional(),
  LOG_LEVEL: z.string().default('debug'),
  NO_COLOR: z.string().optional().transform(Boolean),
  DEMO_MODE: stringBool('false'),
  DEMO_MODE_EMAIL: z.string().optional(),
  DEMO_MODE_PASSWORD: z.string().optional(),
  DEGRADED_MODE: stringBool('false'),
  DATA_DIR: z.string().default(''),
  ASSETS_DIR: z.string().optional(),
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
  USING_LEGACY_SEPARATE_CONTAINERS: stringBool('false'),
  PROMETHEUS_AUTH_TOKEN: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional().default(587),
  SMTP_SECURE: stringBool('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  PROBLEM_REPORTS_EMAIL: z.string().email().optional(),
  EMAIL_VERIFICATION_REQUIRED: stringBool('false'),
  ASSET_STORE_S3_ENDPOINT: z.string().optional(),
  ASSET_STORE_S3_REGION: z.string().optional(),
  ASSET_STORE_S3_BUCKET: z.string().optional(),
  ASSET_STORE_S3_ACCESS_KEY_ID: z.string().optional(),
  ASSET_STORE_S3_SECRET_ACCESS_KEY: z.string().optional(),
  ASSET_STORE_S3_FORCE_PATH_STYLE: stringBool('false'),
  ASSET_STORE_S3_PRESIGNED_URLS: stringBool('false'),
  RATE_LIMITING_ENABLED: stringBool('false'),
  TRUSTED_PROXIES: z
    .string()
    .default('none')
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(p => p),
    )
    .pipe(
      z.array(z.union([z.literal('private'), z.literal('none'), z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]), {
        error: 'TRUSTED_PROXIES must be a comma-separated list of IPs, CIDR ranges, "private" or "none"',
      }),
    ),
  REDIS_URL: z.string().url().optional(),
  DEFAULT_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  DEFAULT_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  DEFAULT_BROWSER_CRAWLING_ENABLED: optionalStringBool(),
  FREE_QUOTA_BOOKMARK_LIMIT: z.coerce.number().optional(),
  FREE_QUOTA_ASSET_SIZE_BYTES: z.coerce.number().optional(),
  FREE_BROWSER_CRAWLING_ENABLED: optionalStringBool(),
  CRAWLER_HTTP_PROXY: z
    .string()
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(p => p),
    )
    .optional(),
  CRAWLER_HTTPS_PROXY: z
    .string()
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(p => p),
    )
    .optional(),
  CRAWLER_NO_PROXY: z
    .string()
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(p => p),
    )
    .optional(),
  CRAWLER_ALLOWED_INTERNAL_HOSTNAMES: z
    .string()
    .transform(val =>
      val
        .split(',')
        .map(p => p.trim())
        .filter(p => p),
    )
    .optional(),
  DB_WAL_MODE: stringBool('false'),
  DB_CACHE_SIZE_MB: z.coerce.number().int().positive().default(16),
  OTEL_TRACING_ENABLED: stringBool('false'),
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: z.string().url().optional(),
  OTEL_SERVICE_NAME: z.string().default('litekeep'),
  OTEL_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1.0),
  EVENT_LOGS_ENABLED: stringBool('false'),
  OTEL_EVENT_LOGS_EXPORT_ENABLED: stringBool('false'),
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: z.string().url().optional(),
})

const serverConfigSchema = allEnv.transform((val, ctx) => {
  const publicUrl = (val.PUBLIC_URL ?? val.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/+$/, '')

  const usesDefaultOpenAIEndpoint = !hasText(val.OLLAMA_BASE_URL) && !hasText(val.OPENAI_BASE_URL)
  const obj = {
    port: val.BACKEND_PORT ?? val.PORT,
    workers: {
      host: val.WORKERS_HOST,
      port: val.WORKERS_PORT,
      enabledWorkers: val.WORKERS_ENABLED_WORKERS,
      disabledWorkers: val.WORKERS_DISABLED_WORKERS,
    },
    apiUrl: val.API_URL,
    publicUrl,
    publicApiUrl: `${publicUrl}/api`,
    signingSecret: () => {
      const secret = val.BETTER_AUTH_SECRET ?? val.NEXTAUTH_SECRET
      if (!hasText(secret)) {
        throw new Error('BETTER_AUTH_SECRET is not set')
      }
      return secret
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
      smtp: hasText(val.SMTP_HOST)
        ? {
            host: val.SMTP_HOST,
            port: val.SMTP_PORT,
            secure: val.SMTP_SECURE,
            user: val.SMTP_USER,
            password: val.SMTP_PASSWORD,
            from: val.SMTP_FROM,
          }
        : undefined,
    },
    problemReports: {
      enabled: hasText(val.PROBLEM_REPORTS_EMAIL),
      email: val.PROBLEM_REPORTS_EMAIL,
    },
    inference: {
      isConfigured: hasText(val.OPENAI_API_KEY) || hasText(val.OLLAMA_BASE_URL),
      numWorkers: val.INFERENCE_NUM_WORKERS,
      jobTimeoutSec: val.INFERENCE_JOB_TIMEOUT_SEC,
      fetchTimeoutSec: val.INFERENCE_FETCH_TIMEOUT_SEC,
      openAIApiKey: val.OPENAI_API_KEY,
      openAIBaseUrl: val.OPENAI_BASE_URL,
      openAIProxyUrl: val.OPENAI_PROXY_URL,
      openAITimeoutSec: val.OPENAI_TIMEOUT_SEC,
      openAIServiceTier: val.OPENAI_SERVICE_TIER,
      openAIReasoningEffort: val.OPENAI_REASONING_EFFORT,
      openAIImageReasoningEffort: val.OPENAI_IMAGE_REASONING_EFFORT,
      ollamaBaseUrl: val.OLLAMA_BASE_URL,
      ollamaKeepAlive: val.OLLAMA_KEEP_ALIVE,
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
      isConfigured:
        hasText(val.OPENAI_API_KEY) || hasText(val.OLLAMA_BASE_URL) || hasText(val.EMBEDDING_OPENAI_BASE_URL),
      enableAutoIndexing:
        val.EMBEDDING_ENABLE_AUTO_INDEXING ?? (usesDefaultOpenAIEndpoint && hasText(val.OPENAI_API_KEY)),
      openAIApiKey: val.EMBEDDING_OPENAI_API_KEY,
      openAIBaseUrl: val.EMBEDDING_OPENAI_BASE_URL,
      textModel: val.EMBEDDING_TEXT_MODEL,
      textModelDimensionOverride: val.EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE,
      dimensions: val.EMBEDDING_DIMENSIONS,
      contextLength: val.EMBEDDING_CONTEXT_LENGTH,
      numWorkers: val.EMBEDDING_NUM_WORKERS,
      jobTimeoutSec: val.EMBEDDING_JOB_TIMEOUT_SEC,
    },
    crawler: {
      numWorkers: val.CRAWLER_NUM_WORKERS,
      headlessBrowser: val.CRAWLER_HEADLESS_BROWSER,
      browserWebUrl: val.BROWSER_WEB_URL,
      browserWebSocketUrl: val.BROWSER_WEBSOCKET_URL,
      browserConnectOnDemand: val.BROWSER_CONNECT_ONDEMAND,
      browserCookiePath: val.BROWSER_COOKIE_PATH,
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
      enableAdblocker: val.CRAWLER_ENABLE_ADBLOCKER,
      enableAutoconsent: val.CRAWLER_ENABLE_AUTOCONSENT,
      ytDlpArguments: val.CRAWLER_YTDLP_ARGS,
      monolithTimeoutSec: val.CRAWLER_MONOLITH_TIMEOUT_SEC,
      monolithArguments: val.CRAWLER_MONOLITH_ARGS,
      parserMemLimitMb: val.CRAWLER_PARSER_MEM_LIMIT_MB,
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
    sandbox: {
      serverEnabled: val.SANDBOX_REMOTE_SERVER_ENABLED,
      url: val.SANDBOX_REMOTE_URL,
      token: val.SANDBOX_REMOTE_TOKEN,
    },
    ocr: {
      langs: val.OCR_LANGS,
      cacheDir: val.OCR_CACHE_DIR,
      confidenceThreshold: val.OCR_CONFIDENCE_THRESHOLD,
      useLLM: val.OCR_USE_LLM,
    },
    search: {
      numWorkers: val.SEARCH_NUM_WORKERS,
      jobTimeoutSec: val.SEARCH_JOB_TIMEOUT_SEC,
      warmOnFocus: val.SEARCH_WARM_ON_FOCUS,
    },
    logLevel: val.LOG_LEVEL,
    logNoColor: val.NO_COLOR,
    demoMode: val.DEMO_MODE
      ? {
          email: val.DEMO_MODE_EMAIL,
          password: val.DEMO_MODE_PASSWORD,
        }
      : undefined,
    degradedMode: val.DEGRADED_MODE,
    dataDir: val.DATA_DIR,
    assetsDir: val.ASSETS_DIR ?? path.join(val.DATA_DIR, 'assets'),
    maxAssetSizeMb: val.MAX_ASSET_SIZE_MB,
    legal: {
      termsOfServiceUrl: val.TERMS_OF_SERVICE_URL,
      privacyPolicyUrl: val.PRIVACY_POLICY_URL,
    },
    allowSigninPageIndexing: val.ALLOW_SIGNIN_PAGE_INDEXING,
    serverVersion: val.SERVER_VERSION,
    changelogVersion: val.CHANGELOG_VERSION,
    disableNewReleaseCheck: val.DISABLE_NEW_RELEASE_CHECK,
    usingLegacySeparateContainers: val.USING_LEGACY_SEPARATE_CONTAINERS,
    webhook: {
      timeoutSec: val.WEBHOOK_TIMEOUT_SEC,
      retryTimes: val.WEBHOOK_RETRY_TIMES,
      numWorkers: val.WEBHOOK_NUM_WORKERS,
      maxWebhooksPerUser: val.MAX_WEBHOOKS_PER_USER,
    },
    feeds: {
      maxRssFeedsPerUser: val.MAX_RSS_FEEDS_PER_USER,
    },
    proxy: {
      httpProxy: val.CRAWLER_HTTP_PROXY,
      httpsProxy: val.CRAWLER_HTTPS_PROXY,
      noProxy: val.CRAWLER_NO_PROXY,
    },
    allowedInternalHostnames: val.CRAWLER_ALLOWED_INTERNAL_HOSTNAMES,
    assetPreprocessing: {
      numWorkers: val.ASSET_PREPROCESSING_NUM_WORKERS,
      jobTimeoutSec: val.ASSET_PREPROCESSING_JOB_TIMEOUT_SEC,
      pdfParserMemLimitMb: val.ASSET_PREPROCESSING_PDF_PARSER_MEM_LIMIT_MB,
    },
    ruleEngine: {
      numWorkers: val.RULE_ENGINE_NUM_WORKERS,
    },
    assetStore: {
      type: hasText(val.ASSET_STORE_S3_ENDPOINT) ? ('s3' as const) : ('filesystem' as const),
      s3: {
        endpoint: val.ASSET_STORE_S3_ENDPOINT,
        region: val.ASSET_STORE_S3_REGION,
        bucket: val.ASSET_STORE_S3_BUCKET,
        accessKeyId: val.ASSET_STORE_S3_ACCESS_KEY_ID,
        secretAccessKey: val.ASSET_STORE_S3_SECRET_ACCESS_KEY,
        forcePathStyle: val.ASSET_STORE_S3_FORCE_PATH_STYLE,
        presignedUrls: val.ASSET_STORE_S3_PRESIGNED_URLS,
      },
    },
    prometheus: {
      enabled: val.PROMETHEUS_AUTH_TOKEN !== undefined,
      metricsToken: val.PROMETHEUS_AUTH_TOKEN ?? crypto.randomBytes(64).toString('hex'),
    },
    rateLimiting: {
      enabled: val.RATE_LIMITING_ENABLED,
    },
    trustedProxies: val.TRUSTED_PROXIES,
    redis: {
      url: val.REDIS_URL,
    },
    quotas: {
      default: {
        bookmarkLimit: val.DEFAULT_QUOTA_BOOKMARK_LIMIT ?? val.FREE_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.DEFAULT_QUOTA_ASSET_SIZE_BYTES ?? val.FREE_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.DEFAULT_BROWSER_CRAWLING_ENABLED ?? val.FREE_BROWSER_CRAWLING_ENABLED ?? null,
      },
    },
    database: {
      walMode: val.DB_WAL_MODE,
      cacheSizeMb: val.DB_CACHE_SIZE_MB,
    },
    tracing: {
      enabled: val.OTEL_TRACING_ENABLED,
      otlpTracesEndpoint: val.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      serviceName: val.OTEL_SERVICE_NAME,
      sampleRate: val.OTEL_SAMPLE_RATE,
    },
    eventLogs: {
      enabled: val.EVENT_LOGS_ENABLED,
      otlpExport: {
        enabled: val.OTEL_EVENT_LOGS_EXPORT_ENABLED,
        endpoint: val.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
      },
    },
  }
  const failure = getConstraintFailure(obj)
  if (failure !== undefined) {
    ctx.addIssue({ code: 'custom', ...failure, fatal: true })
    return z.NEVER
  }
  return obj
})

function getConstraintFailure(obj: {
  auth: { emailVerificationRequired: boolean }
  email: { smtp: unknown }
  problemReports: { enabled: boolean }
  eventLogs: { otlpExport: { enabled: boolean; endpoint: string | undefined } }
  sandbox: { serverEnabled: boolean; url: string | undefined; token: string | undefined }
  embedding: { textModelDimensionOverride: number | undefined; dimensions: number }
}): { message: string; path?: string[] } | undefined {
  if (obj.auth.emailVerificationRequired && obj.email.smtp === undefined) {
    return {
      message: 'To enable email verification, SMTP settings must be configured',
    }
  }
  if (obj.problemReports.enabled && obj.email.smtp === undefined) {
    return {
      message: 'To enable problem reports (PROBLEM_REPORTS_EMAIL), SMTP settings must be configured',
    }
  }
  if (obj.eventLogs.otlpExport.enabled && !hasText(obj.eventLogs.otlpExport.endpoint)) {
    return {
      message: 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT is required when OTEL_EVENT_LOGS_EXPORT_ENABLED is true',
    }
  }
  if ((obj.sandbox.serverEnabled || hasText(obj.sandbox.url)) && !hasText(obj.sandbox.token)) {
    return {
      message: 'SANDBOX_REMOTE_TOKEN is required when SANDBOX_REMOTE_SERVER_ENABLED or SANDBOX_REMOTE_URL is set',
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

const serverConfig: Readonly<z.infer<typeof serverConfigSchema>> = serverConfigSchema.parse(process.env)

/** Explicitly pick public values so server secrets never leak to clients */
export const clientConfig = {
  publicUrl: serverConfig.publicUrl,
  publicApiUrl: serverConfig.publicApiUrl,
  demoMode: serverConfig.demoMode,
  auth: {
    disableSignups: serverConfig.auth.disableSignups,
    disablePasswordAuth: serverConfig.auth.disablePasswordAuth,
    oauthAutoRedirect: serverConfig.auth.oauth.autoRedirect,
  },
  inference: {
    isConfigured: serverConfig.inference.isConfigured,
    inferredTagLang: serverConfig.inference.inferredTagLang,
    enableAutoTagging: serverConfig.inference.enableAutoTagging,
    enableAutoSummarization: serverConfig.inference.enableAutoSummarization,
  },
  chat: {
    enabled: serverConfig.chat.enabled,
  },
  search: {
    semanticSearchEnabled:
      serverConfig.experimentalFeatures.semanticSearch &&
      serverConfig.embedding.enableAutoIndexing &&
      serverConfig.embedding.isConfigured,
    warmOnFocus: serverConfig.search.warmOnFocus,
  },
  crawler: {
    videoDownloadOnDemand: serverConfig.crawler.downloadVideoOnDemand,
  },
  legal: {
    termsOfServiceUrl: serverConfig.legal.termsOfServiceUrl,
    privacyPolicyUrl: serverConfig.legal.privacyPolicyUrl,
  },
  problemReports: {
    enabled: serverConfig.problemReports.enabled,
  },
  serverVersion: serverConfig.serverVersion,
  disableNewReleaseCheck: serverConfig.disableNewReleaseCheck,
}
export type ClientConfig = typeof clientConfig

export default serverConfig
