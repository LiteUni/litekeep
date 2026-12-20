export const MAX_BOOKMARK_TITLE_LENGTH = 1000
export const MAX_BOOKMARK_TEXT_LENGTH = 100_000
export const MAX_BOOKMARK_NOTE_LENGTH = 50_000
export const DEFAULT_READABLE_CONTENT_MAX_CHARS = 12_000
export const MAX_READABLE_CONTENT_MAX_CHARS = 50_000
export const DEFAULT_NUM_BOOKMARKS_PER_PAGE = 20
export const MAX_NUM_BOOKMARKS_PER_PAGE = 100

export const BookmarkTypes = {
  LINK: 'link',
  TEXT: 'text',
  ASSET: 'asset',
  UNKNOWN: 'unknown',
} as const
export type BookmarkType = (typeof BookmarkTypes)[keyof typeof BookmarkTypes]

export const BOOKMARK_SOURCES = ['api', 'web', 'cli', 'mobile', 'extension', 'singlefile', 'rss', 'import'] as const
export type BookmarkSource = (typeof BOOKMARK_SOURCES)[number]

export function isBookmarkSource(value: string): value is BookmarkSource {
  return BOOKMARK_SOURCES.some(source => source === value)
}

export const ASSET_TYPES = [
  'linkHtmlContent',
  'screenshot',
  'pdf',
  'assetScreenshot',
  'bannerImage',
  'fullPageArchive',
  'video',
  'bookmarkAsset',
  'precrawledArchive',
  'userUploaded',
  'avatar',
  'unknown',
] as const
export type AssetType = (typeof ASSET_TYPES)[number]

export const READER_FONT_FAMILY_NAMES = ['serif', 'sans', 'mono'] as const
export type ReaderFontFamily = (typeof READER_FONT_FAMILY_NAMES)[number]

export const READER_DEFAULTS = {
  fontSize: 18,
  lineHeight: 1.6,
  fontFamily: 'serif' as const,
} as const

export const READER_FONT_FAMILIES: Record<ReaderFontFamily, string> = {
  serif: 'ui-serif, Georgia, Cambria, serif',
  sans: 'ui-sans-serif, system-ui, sans-serif',
  mono: 'ui-monospace, Menlo, Monaco, monospace',
} as const

export const READER_SETTING_CONSTRAINTS = {
  fontSize: { min: 12, max: 24, step: 1 },
  lineHeight: { min: 1.2, max: 2.5, step: 0.1 },
} as const

export function formatFontSize(value: number): string {
  return `${value}px`
}

export function formatLineHeight(value: number): string {
  return value.toFixed(1)
}

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 100

export const MAX_LIST_NAME_LENGTH = 100
export const MAX_LIST_DESCRIPTION_LENGTH = 500
export const MAX_NUM_TAGS_PER_PAGE = 1000

export const DEFAULT_NUM_IMPORT_SESSION_RESULTS_PER_PAGE = 50
export const MAX_NUM_IMPORT_SESSION_RESULTS_PER_PAGE = 100

export const DEFAULT_NUM_HIGHLIGHTS_PER_PAGE = 20
export const SUPPORTED_HIGHLIGHT_COLORS = ['yellow', 'red', 'green', 'blue'] as const
export type HighlightColor = (typeof SUPPORTED_HIGHLIGHT_COLORS)[number]

export const API_KEY_FULL_ACCESS_SCOPE = 'fullaccess'

export const API_KEY_SCOPE_RESOURCES = [
  'assets',
  'backups',
  'bookmarks',
  'feeds',
  'highlights',
  'lists',
  'prompts',
  'rules',
  'tags',
  'users',
  'webhooks',
  'importSessions',
] as const

export const API_KEY_ADMIN_SCOPE_RESOURCES = ['bookmarks', 'jobs', 'system', 'users'] as const
export const API_KEY_SCOPE_ACCESS = ['read', 'readwrite'] as const

export type ApiKeyScopeResource = (typeof API_KEY_SCOPE_RESOURCES)[number]
export type ApiKeyAdminScopeResource = (typeof API_KEY_ADMIN_SCOPE_RESOURCES)[number]
export type ApiKeyScopeAccess = (typeof API_KEY_SCOPE_ACCESS)[number]

export const API_KEY_RESOURCE_SCOPES = API_KEY_SCOPE_RESOURCES.flatMap(resource =>
  API_KEY_SCOPE_ACCESS.map(access => `${resource}:${access}` as const),
)

export const API_KEY_ADMIN_SCOPES = API_KEY_ADMIN_SCOPE_RESOURCES.flatMap(resource =>
  API_KEY_SCOPE_ACCESS.map(access => `admin:${resource}:${access}` as const),
)

export const API_KEY_SCOPES = [API_KEY_FULL_ACCESS_SCOPE, ...API_KEY_RESOURCE_SCOPES, ...API_KEY_ADMIN_SCOPES] as const
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

export function getApiKeyScope(resource: ApiKeyScopeResource, access: ApiKeyScopeAccess): ApiKeyScope {
  return `${resource}:${access}`
}

export function getAdminApiKeyScope(resource: ApiKeyAdminScopeResource, access: ApiKeyScopeAccess): ApiKeyScope {
  return `admin:${resource}:${access}`
}

function getReadWriteScopeForReadScope(scope: ApiKeyScope): ApiKeyScope | null {
  return scope.endsWith(':read') ? (scope.replace(/:read$/, ':readwrite') as ApiKeyScope) : null
}

export function apiKeyScopesGrantScope(grantedScopes: ApiKeyScope[], requiredScope: ApiKeyScope): boolean {
  if (grantedScopes.includes(API_KEY_FULL_ACCESS_SCOPE)) {
    return true
  }

  if (grantedScopes.includes(requiredScope)) {
    return true
  }

  const readWriteScope = getReadWriteScopeForReadScope(requiredScope)
  return readWriteScope !== null && grantedScopes.includes(readWriteScope)
}

export const PROBLEM_REPORT_CATEGORIES = ['bug', 'content', 'performance', 'account', 'other'] as const
export type ProblemReportCategory = (typeof PROBLEM_REPORT_CATEGORIES)[number]
export const MAX_PROBLEM_REPORT_RECENT_ERRORS = 20
