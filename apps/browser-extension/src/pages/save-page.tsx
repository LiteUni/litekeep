import type { SaveBookmarkResponse } from '../api/client'
import type { ExtensionSettings } from '../storage/settings'
import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import { Globe, RotateCw, TriangleAlert } from '@lucide/solid'
import { useNavigate } from '@solidjs/router'
import { Match, Switch, createSignal, onSettled } from 'solid-js'
import { ApiError, createLitekeepClient } from '../api/client'
import { notifyBadgeRefresh } from '../background/protocol'
import { captureTabHtml } from '../capture/singlefile'
import { PopupHeader } from '../components/popup-header'
import { StatusMessage } from '../components/status-message'
import { Button } from '../components/ui/button'
import { Spinner } from '../components/ui/spinner'
import { useSettings } from '../storage/settings'
import { hasContentScriptHostPermission } from '../utils/permissions'
import { isBookmarkableTabUrl } from '../utils/url'

type SaveStatus = 'saving' | 'unsupported' | 'unauthorized' | 'error'

async function saveActiveTab(
  current: ExtensionSettings,
  tab: chrome.tabs.Tab,
  tabUrl: string,
  onStageChange: (label: string) => void,
): Promise<{ bookmark: SaveBookmarkResponse; snapshotWarning?: string }> {
  const client = createLitekeepClient(current)
  let snapshotWarning: string | undefined

  if (current.enableSingleFile && tab.id !== undefined && (await hasContentScriptHostPermission(tabUrl))) {
    try {
      onStageChange('Capturing snapshot...')
      const html = await captureTabHtml(tab.id)
      onStageChange('Uploading snapshot...')
      const bookmark = await client.uploadSingleFileBookmark(tabUrl, html, 'append')
      return { bookmark }
    } catch (captureErr) {
      snapshotWarning = captureErr instanceof Error ? captureErr.message : 'Snapshot failed; saved bookmark URL only'
    }
  }

  const bookmark = await client.createBookmark({
    type: BookmarkTypes.LINK,
    url: tabUrl,
    title: tab.title,
    source: 'extension',
  })
  return { bookmark, snapshotWarning }
}

/**
 * Automatically saves the active browser tab when opening the extension popup
 */
export function SavePage() {
  const { settings, signOut } = useSettings()
  const navigate = useNavigate()

  const [status, setStatus] = createSignal<SaveStatus>('saving')
  const [errorMessage, setErrorMessage] = createSignal('')
  const [stageLabel, setStageLabel] = createSignal('Saving page...')

  const runSave = async () => {
    const current = settings()
    if (current.address === '') {
      navigate('/server', { replace: true })
      return
    }
    if (current.apiKey === '') {
      navigate('/signin', { replace: true })
      return
    }

    setStatus('saving')
    setErrorMessage('')
    setStageLabel('Saving page...')

    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
      const tabUrl = activeTab?.url
      if (activeTab === undefined || !isBookmarkableTabUrl(tabUrl)) {
        setStatus('unsupported')
        return
      }

      const { bookmark, snapshotWarning } = await saveActiveTab(current, activeTab, tabUrl, setStageLabel)
      await notifyBadgeRefresh(tabUrl, true)
      navigate(`/bookmark/${bookmark.id}`, {
        replace: true,
        state: {
          bookmark,
          alreadyExists: bookmark.alreadyExists === true,
          tabId: activeTab.id,
          tabUrl,
          snapshotWarning,
        },
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setStatus('unauthorized')
        setErrorMessage('Your session or API key is no longer valid')
        return
      }
      setStatus('error')
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save this bookmark')
    }
  }

  onSettled(() => {
    void runSave()
  })

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader />
      <Switch>
        <Match when={status() === 'saving'}>
          <StatusMessage
            icon={<Spinner class="size-5 text-[var(--accent)]" />}
            title={stageLabel()}
            description="Adding this page to your LiteKeep library"
          />
        </Match>

        <Match when={status() === 'unsupported'}>
          <StatusMessage
            icon={<Globe class="size-5" />}
            title="Page cannot be bookmarked"
            description="LiteKeep can only save standard http or https pages."
            actions={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/options', { state: { canGoBack: true } })}
              >
                Open options
              </Button>
            }
          />
        </Match>

        <Match when={status() === 'unauthorized'}>
          <StatusMessage
            icon={<TriangleAlert class="size-5 text-[var(--warning)]" />}
            title="Authentication required"
            description={errorMessage()}
            actions={
              <Button
                size="sm"
                onClick={() => {
                  void signOut().then(() => navigate('/signin', { replace: true }))
                }}
              >
                Sign in again
              </Button>
            }
          />
        </Match>

        <Match when={status() === 'error'}>
          <StatusMessage
            icon={<TriangleAlert class="size-5 text-[var(--destructive)]" />}
            title="Failed to save page"
            description={errorMessage()}
            actions={
              <>
                <Button size="sm" onClick={() => void runSave()}>
                  <RotateCw class="size-3.5" />
                  Retry
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate('/options', { state: { canGoBack: true } })}
                >
                  Options
                </Button>
              </>
            }
          />
        </Match>
      </Switch>
    </div>
  )
}
