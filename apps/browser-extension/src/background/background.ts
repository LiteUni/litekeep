import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import { createLitekeepClient } from '../api/client'
import {
  clearAllCachedBadges,
  clearCachedBadgeForUrl,
  getCachedBadgeStatus,
  setCachedBadgeStatus,
} from '../storage/badge-cache'
import { loadSettings } from '../storage/settings'
import { isBookmarkableTabUrl } from '../utils/url'
import { runtimeMessageSchema } from './protocol'

const menuOpenLitekeep = 'litekeep-open-dashboard'
const menuSaveToLitekeep = 'litekeep-save-bookmark'
const menuViewPageInLitekeep = 'litekeep-view-page'
const menuRefreshPageBadge = 'litekeep-refresh-page-badge'
const menuClearAllBadgeCache = 'litekeep-clear-badge-cache'
const commandAddLink = 'add-link'

async function createMenu(properties: chrome.contextMenus.CreateProperties): Promise<void> {
  await new Promise<void>(resolve => {
    chrome.contextMenus.create(properties, () => resolve())
  })
}

async function registerContextMenus(): Promise<void> {
  await new Promise<void>(resolve => {
    chrome.contextMenus.removeAll(() => resolve())
  })
  await createMenu({
    id: menuOpenLitekeep,
    title: 'Open LiteKeep',
    contexts: ['action', 'page'],
  })
  await createMenu({
    id: menuSaveToLitekeep,
    title: 'Save to LiteKeep',
    contexts: ['page', 'link', 'selection', 'image'],
  })
  await createMenu({
    id: menuViewPageInLitekeep,
    title: 'View page in LiteKeep',
    contexts: ['page'],
  })
  await createMenu({
    id: menuRefreshPageBadge,
    title: 'Refresh badge for this page',
    contexts: ['action', 'page'],
  })
  await createMenu({
    id: menuClearAllBadgeCache,
    title: 'Clear all badge cache',
    contexts: ['action'],
  })
}

async function setTabBadge(tabId: number, bookmarked: boolean): Promise<void> {
  await chrome.action.setBadgeText({ tabId, text: bookmarked ? '✓' : '' })
  if (bookmarked) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#4f46e5' })
  }
}

/**
 * Resolves and renders the saved-status badge for a tab URL using cached or live state
 */
export async function updateBadgeForTab(tabId: number, url: string | undefined, forceRefresh = false): Promise<void> {
  const settings = await loadSettings()
  if (!settings.enableBadge || settings.address === '' || settings.apiKey === '' || !isBookmarkableTabUrl(url)) {
    await setTabBadge(tabId, false)
    return
  }

  if (!forceRefresh) {
    const cached = await getCachedBadgeStatus(url)
    if (cached !== null) {
      await setTabBadge(tabId, cached)
      return
    }
  }

  try {
    const client = createLitekeepClient(settings)
    const { bookmarkId } = await client.checkUrl(url)
    await setCachedBadgeStatus(url, bookmarkId)
    await setTabBadge(tabId, bookmarkId !== null)
  } catch {
    await setTabBadge(tabId, false)
  }
}

async function refreshActiveTabBadge(forceRefresh = false): Promise<void> {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (activeTab?.id !== undefined) {
    await updateBadgeForTab(activeTab.id, activeTab.url, forceRefresh)
  }
}

async function saveFromContextClick(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<void> {
  const settings = await loadSettings()
  if (settings.address === '' || settings.apiKey === '') {
    return
  }
  const client = createLitekeepClient(settings)

  let createdId: string | undefined
  let savedUrl: string | undefined

  if (info.selectionText !== undefined && info.selectionText.trim() !== '') {
    const created = await client.createBookmark({
      type: BookmarkTypes.TEXT,
      text: info.selectionText.trim(),
      sourceUrl: isBookmarkableTabUrl(tab?.url) ? tab.url : undefined,
      source: 'extension',
    })
    createdId = created.id
  } else {
    const targetUrl = info.linkUrl ?? info.srcUrl ?? info.pageUrl ?? tab?.url
    if (!isBookmarkableTabUrl(targetUrl)) {
      return
    }
    const created = await client.createBookmark({
      type: BookmarkTypes.LINK,
      url: targetUrl,
      source: 'extension',
    })
    createdId = created.id
    savedUrl = targetUrl
    await setCachedBadgeStatus(targetUrl, created.id)
    if (tab?.id !== undefined && tab.url === targetUrl) {
      await setTabBadge(tab.id, true)
    }
  }

  if (createdId !== undefined && savedUrl === undefined && tab?.id !== undefined) {
    await setTabBadge(tab.id, false)
  }
}

async function openTabBookmarkOrDashboard(url: string | undefined): Promise<void> {
  const settings = await loadSettings()
  if (settings.address === '') {
    return
  }
  if (settings.apiKey !== '' && isBookmarkableTabUrl(url)) {
    try {
      const client = createLitekeepClient(settings)
      const { bookmarkId } = await client.checkUrl(url)
      if (bookmarkId !== null) {
        await chrome.tabs.create({ url: `${settings.address}/dashboard/preview/${bookmarkId}` })
        return
      }
    } catch {
      // Fall back to dashboard root when lookup fails
    }
  }
  await chrome.tabs.create({ url: `${settings.address}/dashboard` })
}

chrome.runtime.onInstalled.addListener(() => {
  void registerContextMenus()
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void (async () => {
    const settings = await loadSettings()
    switch (info.menuItemId) {
      case menuOpenLitekeep:
        if (settings.address !== '') {
          await chrome.tabs.create({ url: `${settings.address}/dashboard` })
        }
        break
      case menuSaveToLitekeep:
        await saveFromContextClick(info, tab)
        break
      case menuViewPageInLitekeep:
        await openTabBookmarkOrDashboard(tab?.url ?? info.pageUrl)
        break
      case menuRefreshPageBadge:
        if (tab?.id !== undefined && tab.url !== undefined) {
          await clearCachedBadgeForUrl(tab.url)
          await updateBadgeForTab(tab.id, tab.url, true)
        }
        break
      case menuClearAllBadgeCache:
        await clearAllCachedBadges()
        await refreshActiveTabBadge(true)
        break
    }
  })()
})

chrome.commands.onCommand.addListener(command => {
  if (command !== commandAddLink) {
    return
  }
  // Open popup synchronously so the browser retains the command user gesture
  void chrome.action.openPopup().catch(async () => {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (activeTab?.id !== undefined && isBookmarkableTabUrl(activeTab.url)) {
      const settings = await loadSettings()
      if (settings.address !== '' && settings.apiKey !== '') {
        const client = createLitekeepClient(settings)
        const created = await client.createBookmark({
          type: BookmarkTypes.LINK,
          url: activeTab.url,
          source: 'extension',
        })
        await setCachedBadgeStatus(activeTab.url, created.id)
        await setTabBadge(activeTab.id, true)
      }
    }
  })
})

chrome.tabs.onActivated.addListener(activeInfo => {
  void (async () => {
    const tab = await chrome.tabs.get(activeInfo.tabId)
    await updateBadgeForTab(activeInfo.tabId, tab.url)
  })()
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' || changeInfo.url !== undefined) {
    void updateBadgeForTab(tabId, changeInfo.url ?? tab.url)
  }
})

chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
  const parsed = runtimeMessageSchema.safeParse(rawMessage)
  if (!parsed.success) {
    return false
  }

  void (async () => {
    const message = parsed.data
    if (message.bookmarked === undefined) {
      await clearCachedBadgeForUrl(message.url)
    } else {
      await setCachedBadgeStatus(message.url, message.bookmarked ? 'cached' : null)
    }
    const tabs = await chrome.tabs.query({ url: message.url })
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        if (message.bookmarked !== undefined) {
          await setTabBadge(tab.id, message.bookmarked)
        } else {
          await updateBadgeForTab(tab.id, tab.url, true)
        }
      }
    }
    sendResponse({ ok: true })
  })()
  return true
})
