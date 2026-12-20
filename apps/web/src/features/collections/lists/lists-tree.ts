import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'

export interface ListTreeNode {
  list: ZBookmarkList
  children: ListTreeNode[]
  depth: number
}

export const defaultListIcons = [
  '📁',
  '📚',
  '🔖',
  '⭐',
  '💡',
  '📖',
  '🎬',
  '🎵',
  '🧪',
  '🛠️',
  '📰',
  '📌',
  '🚀',
  '🧠',
  '🎨',
  '💼',
]

export function buildListTree(lists: ZBookmarkList[]): ListTreeNode[] {
  const byId = new Map<string, ZBookmarkList>()
  for (const list of lists) {
    byId.set(list.id, list)
  }

  const childrenByParent = new Map<string | null, ZBookmarkList[]>()
  for (const list of lists) {
    const parentKey =
      list.parentId !== null && byId.has(list.parentId) && list.parentId !== list.id ? list.parentId : null
    const bucket = childrenByParent.get(parentKey)
    if (bucket) {
      bucket.push(list)
    } else {
      childrenByParent.set(parentKey, [list])
    }
  }

  const visited = new Set<string>()
  function buildNodes(parentId: string | null, depth: number): ListTreeNode[] {
    const items = childrenByParent.get(parentId) ?? []
    const nodes: ListTreeNode[] = []
    for (const item of items) {
      if (visited.has(item.id)) {
        continue
      }
      visited.add(item.id)
      nodes.push({
        list: item,
        depth,
        children: buildNodes(item.id, depth + 1),
      })
    }
    return nodes
  }

  return buildNodes(null, 0)
}

export function collectDescendantIds(lists: ZBookmarkList[], rootId: string): Set<string> {
  const result = new Set<string>([rootId])
  let added = true
  while (added) {
    added = false
    for (const item of lists) {
      if (item.parentId !== null && result.has(item.parentId) && !result.has(item.id)) {
        result.add(item.id)
        added = true
      }
    }
  }
  return result
}
