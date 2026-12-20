import { vi } from 'vitest'

type StorageListener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void

export interface ChromeMockController {
  syncStore: Record<string, unknown>
  localStore: Record<string, unknown>
  setActiveTab: (tab: Partial<chrome.tabs.Tab>) => void
  triggerInstalled: () => void
  triggerContextMenuClick: (info: Partial<chrome.contextMenus.OnClickData>, tab?: Partial<chrome.tabs.Tab>) => void
  triggerCommand: (command: string) => void
  triggerMessage: (message: unknown) => Promise<{ asyncHandled: boolean; response: unknown }>
  triggerTabActivated: (tabId: number) => void
  triggerTabUpdated: (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo, tab: Partial<chrome.tabs.Tab>) => void
  spies: {
    setBadgeText: ReturnType<typeof vi.fn>
    setBadgeBackgroundColor: ReturnType<typeof vi.fn>
    setIcon: ReturnType<typeof vi.fn>
    openPopup: ReturnType<typeof vi.fn>
    tabsCreate: ReturnType<typeof vi.fn>
    contextMenusCreate: ReturnType<typeof vi.fn>
    contextMenusRemoveAll: ReturnType<typeof vi.fn>
    permissionsContains: ReturnType<typeof vi.fn>
    permissionsRequest: ReturnType<typeof vi.fn>
    executeScript: ReturnType<typeof vi.fn>
  }
}

/**
 * Installs stateful Chrome MV3 extension APIs and missing top-layer DOM methods in jsdom
 */
export function setupChromeMock(): ChromeMockController {
  const syncStore: Record<string, unknown> = {}
  const localStore: Record<string, unknown> = {}
  const storageListeners = new Set<StorageListener>()
  const installedListeners: Array<() => void> = []
  const menuClickListeners: Array<(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void> = []
  const commandListeners: Array<(command: string) => void> = []
  const tabActivatedListeners: Array<(info: { tabId: number }) => void> = []
  const tabUpdatedListeners: Array<
    (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => void
  > = []
  const messageListeners: Array<
    (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void) => boolean
  > = []

  let activeTab: chrome.tabs.Tab = {
    id: 42,
    index: 0,
    pinned: false,
    highlighted: true,
    windowId: 1,
    active: true,
    incognito: false,
    selected: true,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    groupId: -1,
    lastAccessed: 0,
    url: 'https://example.com/article',
    title: 'Example Article',
  }

  const createArea = (store: Record<string, unknown>, areaName: string) => ({
    get: vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
      if (keys === undefined || keys === null) {
        return { ...store }
      }
      if (typeof keys === 'string') {
        return keys in store ? { [keys]: store[keys] } : {}
      }
      if (Array.isArray(keys)) {
        const result: Record<string, unknown> = {}
        for (const key of keys) {
          if (key in store) {
            result[key] = store[key]
          }
        }
        return result
      }
      const result: Record<string, unknown> = { ...keys }
      for (const key of Object.keys(keys)) {
        if (key in store) {
          result[key] = store[key]
        }
      }
      return result
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const changes: Record<string, chrome.storage.StorageChange> = {}
      for (const [key, nextVal] of Object.entries(items)) {
        changes[key] = { oldValue: store[key], newValue: nextVal }
        store[key] = nextVal
      }
      for (const listener of storageListeners) {
        listener(changes, areaName)
      }
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys]
      const changes: Record<string, chrome.storage.StorageChange> = {}
      for (const key of list) {
        if (key in store) {
          changes[key] = { oldValue: store[key], newValue: undefined }
          delete store[key]
        }
      }
      if (Object.keys(changes).length > 0) {
        for (const listener of storageListeners) {
          listener(changes, areaName)
        }
      }
    }),
  })

  const setBadgeText = vi.fn(async () => undefined)
  const setBadgeBackgroundColor = vi.fn(async () => undefined)
  const setIcon = vi.fn(async () => undefined)
  const openPopup = vi.fn(async () => undefined)
  const tabsCreate = vi.fn(async (props: chrome.tabs.CreateProperties) => ({ ...activeTab, url: props.url }))
  const contextMenusCreate = vi.fn((_props: chrome.contextMenus.CreateProperties, cb?: () => void) => cb?.())
  const contextMenusRemoveAll = vi.fn((cb?: () => void) => cb?.())
  const permissionsContains = vi.fn(async () => false)
  const permissionsRequest = vi.fn(async () => true)
  const executeScript = vi.fn(async () => [])

  const chromeStub = {
    storage: {
      sync: createArea(syncStore, 'sync'),
      local: createArea(localStore, 'local'),
      onChanged: {
        addListener: (fn: StorageListener) => storageListeners.add(fn),
        removeListener: (fn: StorageListener) => storageListeners.delete(fn),
      },
    },
    tabs: {
      query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo) => {
        if (queryInfo.url !== undefined && queryInfo.url !== activeTab.url) {
          return []
        }
        return [activeTab]
      }),
      get: vi.fn(async () => activeTab),
      create: tabsCreate,
      sendMessage: vi.fn(async () => ({ success: true, html: '<html><body>Snapshot</body></html>' })),
      onActivated: { addListener: (fn: (info: { tabId: number }) => void) => tabActivatedListeners.push(fn) },
      onUpdated: {
        addListener: (fn: (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => void) =>
          tabUpdatedListeners.push(fn),
      },
    },
    action: {
      setBadgeText,
      setBadgeBackgroundColor,
      setIcon,
      openPopup,
    },
    contextMenus: {
      removeAll: contextMenusRemoveAll,
      create: contextMenusCreate,
      onClicked: {
        addListener: (fn: (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void) =>
          menuClickListeners.push(fn),
      },
    },
    commands: {
      onCommand: {
        addListener: (fn: (command: string) => void) => commandListeners.push(fn),
      },
    },
    permissions: {
      contains: permissionsContains,
      request: permissionsRequest,
    },
    scripting: {
      executeScript,
    },
    runtime: {
      onInstalled: {
        addListener: (fn: () => void) => installedListeners.push(fn),
      },
      onMessage: {
        addListener: (
          fn: (
            message: unknown,
            sender: chrome.runtime.MessageSender,
            sendResponse: (response?: unknown) => void,
          ) => boolean,
        ) => messageListeners.push(fn),
      },
      sendMessage: vi.fn(async () => ({ ok: true })),
    },
  }

  Object.defineProperty(globalThis, 'chrome', {
    value: chromeStub,
    configurable: true,
    writable: true,
  })

  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function () {
      if (!this.isConnected) {
        throw new DOMException('Dialog element is not connected', 'InvalidStateError')
      }
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
  }

  if (typeof HTMLElement !== 'undefined') {
    const openPopovers = new WeakSet<Element>()
    const originalMatches = Object.getOwnPropertyDescriptor(Element.prototype, 'matches')?.value as
      | ((selector: string) => boolean)
      | undefined
    Object.defineProperty(HTMLElement.prototype, 'matches', {
      configurable: true,
      writable: true,
      value(this: Element, selector: string) {
        if (selector === ':popover-open') {
          return openPopovers.has(this)
        }
        return originalMatches !== undefined ? originalMatches.call(this, selector) : false
      },
    })
    HTMLElement.prototype.showPopover = function () {
      openPopovers.add(this)
      this.style.display = 'block'
    }
    HTMLElement.prototype.hidePopover = function () {
      openPopovers.delete(this)
      this.style.display = 'none'
    }
  }

  if (typeof window !== 'undefined') {
    window.scrollTo = () => undefined
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    })
  }

  return {
    syncStore,
    localStore,
    setActiveTab: patch => {
      activeTab = { ...activeTab, ...patch }
    },
    triggerInstalled: () => {
      for (const listener of installedListeners) listener()
    },
    triggerContextMenuClick: (info, tab) => {
      const resolvedInfo = {
        editable: false,
        menuItemId: '',
        pageUrl: activeTab.url,
        ...info,
      } as chrome.contextMenus.OnClickData
      const resolvedTab = tab !== undefined ? { ...activeTab, ...tab } : activeTab
      for (const listener of menuClickListeners) listener(resolvedInfo, resolvedTab)
    },
    triggerCommand: command => {
      for (const listener of commandListeners) listener(command)
    },
    triggerMessage: async message => {
      let responseValue: unknown
      let asyncHandled = false
      await new Promise<void>(resolve => {
        let pending = false
        for (const listener of messageListeners) {
          const handled = listener(message, {}, resp => {
            responseValue = resp
            resolve()
          })
          if (handled) {
            asyncHandled = true
            pending = true
          }
        }
        if (!pending) {
          resolve()
        }
      })
      return { asyncHandled, response: responseValue }
    },
    triggerTabActivated: tabId => {
      for (const listener of tabActivatedListeners) listener({ tabId })
    },
    triggerTabUpdated: (tabId, changeInfo, tab) => {
      for (const listener of tabUpdatedListeners) {
        listener(tabId, changeInfo, { ...activeTab, ...tab })
      }
    },
    spies: {
      setBadgeText,
      setBadgeBackgroundColor,
      setIcon,
      openPopup,
      tabsCreate,
      contextMenusCreate,
      contextMenusRemoveAll,
      permissionsContains,
      permissionsRequest,
      executeScript,
    },
  }
}
