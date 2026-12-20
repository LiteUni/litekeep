export interface Bookmark {
  id: string
  title: string | null
  content: {
    type: string
    title: string
    url?: string
    text?: string
    htmlContent?: string
    description?: string
  }
  tags: Array<{ name: string; attachedBy?: 'ai' | 'human' }>
}

export interface TokenUsage {
  promptTokens?: number
  cachedTokens?: number
}

export interface ComparisonResult {
  bookmark: Bookmark
  modelA: string
  modelATags: string[]
  modelAUsage?: TokenUsage
  modelB: string
  modelBTags: string[]
  modelBUsage?: TokenUsage
  winner?: 'modelA' | 'modelB' | 'skip'
}
