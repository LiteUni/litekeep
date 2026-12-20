import { getPageData, init } from 'single-file-core/single-file.js'

const listenerMarker = '__litekeepSingleFileRegistered'

const defaultCaptureOptions = {
  removeHiddenElements: true,
  removeUnusedStyles: true,
  removeUnusedFonts: true,
  compressHTML: true,
  blockScripts: true,
  blockImages: false,
  removeFrames: true,
  removeAlternativeFonts: true,
  removeAlternativeMedias: true,
  removeAlternativeImages: true,
  groupDuplicateImages: true,
  maxResourceSizeEnabled: true,
  maxResourceSize: 10 * 1024 * 1024,
}

if (Reflect.get(window, listenerMarker) !== true) {
  Reflect.set(window, listenerMarker, true)
  init({})

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === 'CAPTURE_PAGE') {
      void (async () => {
        try {
          const pageData = await getPageData(defaultCaptureOptions, {}, document, window)
          sendResponse({ success: true, html: pageData.content })
        } catch (error) {
          sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) })
        }
      })()
      return true
    }
    return false
  })
}
