import type { LitekeepApiSchemas } from '@liteuni/litekeep-sdk'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { turndownService } from './shared.ts'

export function toMcpToolError(error: LitekeepApiSchemas['Error'] | string | undefined): CallToolResult {
  let message = 'Something went wrong'
  if (typeof error === 'string') {
    message = error
  } else if (error !== undefined) {
    message = JSON.stringify(error)
  }

  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  }
}

export function pickDefined<T extends object>(input: T): Partial<T> {
  const out: Partial<T> = {}
  for (const key of Object.keys(input) as (keyof T)[]) {
    if (input[key] !== undefined) {
      out[key] = input[key]
    }
  }
  return out
}

export function compactTag(tag: LitekeepApiSchemas['Tag']): string {
  const aiCount = tag.numBookmarksByAttachedType.ai ?? 0
  const humanCount = tag.numBookmarksByAttachedType.human ?? 0
  return `Tag ID: ${tag.id}\nName: ${tag.name}\nBookmarks: ${tag.numBookmarks} (human: ${humanCount}, ai: ${aiCount})`
}

export function compactList(list: LitekeepApiSchemas['List']): string {
  return [
    `List ID: ${list.id}`,
    `Name: ${list.name}`,
    `Icon: ${list.icon}`,
    `Type: ${list.type}`,
    `Description: ${list.description ?? ''}`,
    `Parent ID: ${list.parentId ?? ''}`,
    `Query: ${list.query ?? ''}`,
    `Public: ${list.public}`,
    `Has collaborators: ${list.hasCollaborators}`,
    `User role: ${list.userRole}`,
  ].join('\n')
}

export function compactHighlight(highlight: LitekeepApiSchemas['Highlight']): string {
  return [
    `Highlight ID: ${highlight.id}`,
    `Bookmark ID: ${highlight.bookmarkId}`,
    `Created at: ${highlight.createdAt}`,
    `Range: ${highlight.startOffset}-${highlight.endOffset}`,
    `Color: ${highlight.color}`,
    `Text: ${highlight.text ?? ''}`,
    `Note: ${highlight.note ?? ''}`,
  ].join('\n')
}

function formatBookmarkContentSection(
  content: LitekeepApiSchemas['Bookmark']['content'],
  includeContent: boolean,
): string {
  if (content.type === 'link') {
    const base = `Bookmark type: link\nBookmarked URL: ${content.url}\ndescription: ${content.description ?? ''}\nauthor: ${content.author ?? ''}\npublisher: ${content.publisher ?? ''}`
    if (
      includeContent &&
      content.htmlContent !== null &&
      content.htmlContent !== undefined &&
      content.htmlContent.length > 0
    ) {
      return `${base}\n  Content: ${turndownService.turndown(content.htmlContent)}`
    }
    return base
  }
  if (content.type === 'text') {
    return `Bookmark type: text\n  Source URL: ${content.sourceUrl ?? ''}\n  Text: ${content.text}`
  }
  if (content.type === 'asset') {
    const base = `Bookmark type: media\nAsset ID: ${content.assetId}\nAsset type: ${content.assetType}\nSource URL: ${content.sourceUrl ?? ''}`
    if (includeContent && content.content !== null && content.content !== undefined && content.content.length > 0) {
      return `${base}\n  Content: ${content.content}`
    }
    return base
  }
  return 'Bookmark type: unknown'
}

export function compactBookmark(
  bookmark: LitekeepApiSchemas['Bookmark'],
  options: { includeContent?: boolean } = {},
): string {
  const includeContent = options.includeContent ?? false
  const contentSection = formatBookmarkContentSection(bookmark.content, includeContent)
  const assets =
    bookmark.assets.length > 0
      ? bookmark.assets
          .map(
            asset =>
              `${asset.id} (${asset.assetType}${asset.fileName !== null && asset.fileName !== undefined && asset.fileName.length > 0 ? `, ${asset.fileName}` : ''})`,
          )
          .join(', ')
      : 'none'

  const linkTitle = bookmark.content.type === 'link' ? bookmark.content.title : undefined
  const title = bookmark.title ?? linkTitle ?? ''

  return `Bookmark ID: ${bookmark.id}
  Created at: ${bookmark.createdAt}
  Modified at: ${bookmark.modifiedAt ?? ''}
  Title: ${title}
  Archived: ${bookmark.archived}
  Favourited: ${bookmark.favourited}
  Source: ${bookmark.source ?? ''}
  Tagging status: ${bookmark.taggingStatus ?? ''}
  Summarization status: ${bookmark.summarizationStatus ?? ''}
  Embedding status: ${bookmark.embeddingStatus ?? ''}
  Summary: ${bookmark.summary ?? ''}
  Note: ${bookmark.note ?? ''}
  ${contentSection}
  Tags: ${bookmark.tags.map(t => t.name).join(', ')}
  Assets: ${assets}`
}
