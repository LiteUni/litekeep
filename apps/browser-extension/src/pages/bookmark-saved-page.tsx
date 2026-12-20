import type { ApiTag, SaveBookmarkResponse } from '../api/client'
import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { ZBookmarkList } from '@liteuni/litekeep-shared/schemas/lists'
import { BookmarkTypes } from '@liteuni/litekeep-shared/constants'
import {
  getBookmarkRefreshInterval,
  isBookmarkStillCrawling,
  isBookmarkStillTagging,
} from '@liteuni/litekeep-shared/utils/bookmark-utils'
import { BookmarkCheck, Camera, ExternalLink, RotateCw, Trash2 } from '@lucide/solid'
import { useLocation, useNavigate } from '@solidjs/router'
import { Show, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js'
import { createLitekeepClient } from '../api/client'
import { notifyBadgeRefresh } from '../background/protocol'
import { captureTabHtml } from '../capture/singlefile'
import { BookmarkLists } from '../components/bookmark/bookmark-lists'
import { ListsSelector } from '../components/bookmark/lists-selector'
import { NoteEditor } from '../components/bookmark/note-editor'
import { TagList } from '../components/bookmark/tag-list'
import { TagsSelector } from '../components/bookmark/tags-selector'
import { TitleEditor } from '../components/bookmark/title-editor'
import { PopupHeader } from '../components/popup-header'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Spinner } from '../components/ui/spinner'
import { useSettings } from '../storage/settings'
import { requestContentScriptHostPermission } from '../utils/permissions'
import { extractUrlDomain, openExtensionTab } from '../utils/url'

interface BookmarkSavedRouteState {
  bookmark?: SaveBookmarkResponse
  alreadyExists?: boolean
  tabId?: number
  tabUrl?: string
  snapshotWarning?: string
}

export interface BookmarkSavedPageProps {
  bookmarkId: string
}

function getBookmarkTitle(bookmark: ZBookmark): string {
  if (bookmark.title !== null && bookmark.title !== undefined && bookmark.title !== '') {
    return bookmark.title
  }
  if (
    bookmark.content.type === BookmarkTypes.LINK &&
    bookmark.content.title !== null &&
    bookmark.content.title !== undefined
  ) {
    return bookmark.content.title
  }
  return ''
}

function getBookmarkUrl(bookmark: ZBookmark, fallbackUrl?: string): string {
  if (bookmark.content.type === BookmarkTypes.LINK) {
    return bookmark.content.url
  }
  return fallbackUrl ?? ''
}

/**
 * Interactive confirmation and metadata editor shown right after saving a bookmark
 */
export function BookmarkSavedPage(props: BookmarkSavedPageProps) {
  const { settings } = useSettings()
  const location = useLocation<BookmarkSavedRouteState>()
  const navigate = useNavigate()

  const initialState = untrack(() => location.state) ?? {}
  const [bookmark, setBookmark] = createSignal<ZBookmark | undefined>(initialState.bookmark)
  const [alreadyExists] = createSignal(initialState.alreadyExists === true)
  const [allTags, setAllTags] = createSignal<ApiTag[]>([])
  const [allLists, setAllLists] = createSignal<ZBookmarkList[]>([])
  const [memberLists, setMemberLists] = createSignal<ZBookmarkList[]>([])
  const [loading, setLoading] = createSignal(initialState.bookmark === undefined)
  const [error, setError] = createSignal<string | null>(initialState.snapshotWarning ?? null)
  const [capturingSnapshot, setCapturingSnapshot] = createSignal(false)
  const [snapshotDone, setSnapshotDone] = createSignal(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)

  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const getClient = () => createLitekeepClient(settings())

  const scheduleNextPoll = (latest: ZBookmark) => {
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer)
      pollTimer = undefined
    }
    if (disposed) return
    if (!isBookmarkStillTagging(latest) && !isBookmarkStillCrawling(latest)) {
      return
    }
    const intervalMs = getBookmarkRefreshInterval(latest)
    if (intervalMs === false) {
      return
    }
    pollTimer = setTimeout(() => {
      void getClient()
        .getBookmark(props.bookmarkId)
        .then(updated => {
          if (!disposed) {
            setBookmark(updated)
            scheduleNextPoll(updated)
          }
        })
        .catch(() => {
          // Avoid clearing visible metadata on transient background poll failure
        })
    }, intervalMs)
  }

  const refreshBookmarkOnly = async () => {
    const latest = await getClient().getBookmark(props.bookmarkId)
    if (!disposed) {
      setBookmark(latest)
      scheduleNextPoll(latest)
    }
  }

  const loadAll = async () => {
    try {
      const client = getClient()
      const [fetchedBookmark, tagsRes, listsRes, bookmarkListsRes] = await Promise.all([
        client.getBookmark(props.bookmarkId),
        client.listTags(),
        client.listLists(),
        client.getBookmarkLists(props.bookmarkId),
      ])
      if (disposed) return
      setBookmark(fetchedBookmark)
      setAllTags(tagsRes.tags)
      setAllLists(listsRes.lists)
      setMemberLists(bookmarkListsRes.lists)
      scheduleNextPoll(fetchedBookmark)
    } catch (err) {
      if (!disposed) {
        setError(err instanceof Error ? err.message : 'Failed to load bookmark details')
      }
    } finally {
      if (!disposed) {
        setLoading(false)
      }
    }
  }

  onSettled(() => {
    void loadAll()
  })

  onCleanup(() => {
    disposed = true
    if (pollTimer !== undefined) {
      clearTimeout(pollTimer)
    }
  })

  const currentUrl = createMemo(() => {
    const current = bookmark()
    return current !== undefined ? getBookmarkUrl(current, initialState.tabUrl) : (initialState.tabUrl ?? '')
  })

  const handleOpenBookmark = () => {
    const address = settings().address
    if (address !== '') {
      openExtensionTab(`${address}/dashboard/preview/${props.bookmarkId}`)
    }
  }

  const handleCaptureSnapshot = () => {
    const targetUrl = currentUrl()
    if (targetUrl === '' || capturingSnapshot()) return

    // Request host permission synchronously off click gesture before awaiting anything
    const permissionPromise = requestContentScriptHostPermission(targetUrl)
    setError(null)
    setSnapshotDone(false)
    setCapturingSnapshot(true)

    void (async () => {
      try {
        const granted = await permissionPromise
        if (!granted) {
          setError('Site permission was declined for SingleFile snapshot capture')
          return
        }
        let targetTabId = initialState.tabId
        if (targetTabId === undefined) {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
          targetTabId = activeTab?.id
        }
        if (targetTabId === undefined) {
          throw new Error('Active tab could not be resolved for snapshot capture')
        }
        const html = await captureTabHtml(targetTabId)
        const updated = await getClient().uploadSingleFileBookmark(targetUrl, html, 'overwrite')
        setBookmark(updated)
        setSnapshotDone(true)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to capture SingleFile snapshot')
      } finally {
        setCapturingSnapshot(false)
      }
    })()
  }

  const handleSaveTitle = async (nextTitle: string | null) => {
    const updated = await getClient().updateBookmark(props.bookmarkId, { title: nextTitle })
    setBookmark(updated)
  }

  const handleRemoveTag = async (tagId: string) => {
    await getClient().detachTags(props.bookmarkId, [{ tagId }])
    await refreshBookmarkOnly()
  }

  const handleAttachTag = async (tagInput: { tagId?: string; tagName?: string }) => {
    const client = getClient()
    await client.attachTags(props.bookmarkId, [tagInput])
    const [latestBookmark, tagsRes] = await Promise.all([client.getBookmark(props.bookmarkId), client.listTags()])
    setBookmark(latestBookmark)
    setAllTags(tagsRes.tags)
  }

  const handleRemoveFromList = async (listId: string) => {
    const client = getClient()
    await client.removeBookmarkFromList(listId, props.bookmarkId)
    const res = await client.getBookmarkLists(props.bookmarkId)
    setMemberLists(res.lists)
  }

  const handleToggleList = async (listId: string, isMember: boolean) => {
    const client = getClient()
    if (isMember) {
      await client.removeBookmarkFromList(listId, props.bookmarkId)
    } else {
      await client.addBookmarkToList(listId, props.bookmarkId)
    }
    const res = await client.getBookmarkLists(props.bookmarkId)
    setMemberLists(res.lists)
  }

  const handleSaveNote = async (note: string) => {
    const updated = await getClient().updateBookmark(props.bookmarkId, { note })
    setBookmark(updated)
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      const targetUrl = currentUrl()
      await getClient().deleteBookmark(props.bookmarkId)
      if (targetUrl !== '') {
        await notifyBadgeRefresh(targetUrl, false)
      }
      setConfirmDeleteOpen(false)
      navigate('/bookmarkdeleted', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bookmark')
      setConfirmDeleteOpen(false)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader />

      <Show
        when={!loading() && bookmark() !== undefined}
        fallback={
          <div class="flex flex-1 items-center justify-center p-6">
            <Spinner class="size-5 text-[var(--fg-muted)]" />
          </div>
        }
      >
        <main class="flex flex-1 flex-col gap-3.5 p-4">
          <div class="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2">
            <div class="flex min-w-0 items-center gap-2">
              <BookmarkCheck class="size-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
              <div class="min-w-0">
                <p class="text-xs font-semibold text-[var(--fg)]">
                  {alreadyExists() ? 'Already in LiteKeep' : 'Saved to LiteKeep'}
                </p>
                <Show when={currentUrl() !== ''}>
                  <p class="truncate text-[11px] text-[var(--fg-subtle)]">{extractUrlDomain(currentUrl())}</p>
                </Show>
              </div>
            </div>
            <Show when={isBookmarkStillCrawling(bookmark()!)}>
              <Badge variant="outline" class="shrink-0 gap-1">
                <RotateCw class="size-2.5 animate-spin" aria-hidden="true" />
                Crawling
              </Badge>
            </Show>
          </div>

          <Show when={error() !== null}>
            <Callout variant="destructive">{error()}</Callout>
          </Show>

          <Show when={snapshotDone()}>
            <Callout variant="success">Offline SingleFile snapshot uploaded</Callout>
          </Show>

          <div class="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg-elevated)] p-3">
            <TitleEditor title={getBookmarkTitle(bookmark()!)} onSave={handleSaveTitle} />
          </div>

          <section class="space-y-2">
            <h3 class="text-xs font-medium text-[var(--fg-muted)]">Tags</h3>
            <TagList
              tags={bookmark()!.tags}
              isTagging={isBookmarkStillTagging(bookmark()!)}
              onRemoveTag={handleRemoveTag}
            />
            <TagsSelector
              availableTags={allTags()}
              attachedTagIds={bookmark()!.tags.map(t => t.id)}
              onAttachTag={handleAttachTag}
            />
          </section>

          <section class="space-y-2">
            <h3 class="text-xs font-medium text-[var(--fg-muted)]">Lists</h3>
            <BookmarkLists lists={memberLists()} onRemoveFromList={handleRemoveFromList} />
            <ListsSelector
              allLists={allLists()}
              memberListIds={memberLists().map(l => l.id)}
              onToggleList={handleToggleList}
            />
          </section>

          <NoteEditor note={bookmark()!.note} onSave={handleSaveNote} />

          <div class="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <div class="flex items-center gap-1.5">
              <Button variant="outline" size="sm" onClick={handleOpenBookmark}>
                <ExternalLink class="size-3.5" />
                Open
              </Button>
              <Show when={currentUrl() !== ''}>
                <Button variant="secondary" size="sm" loading={capturingSnapshot()} onClick={handleCaptureSnapshot}>
                  <Camera class="size-3.5" />
                  Snapshot
                </Button>
              </Show>
            </div>
            <Button
              variant="destructive"
              size="sm"
              aria-label="Delete bookmark"
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Trash2 class="size-3.5" />
              Delete
            </Button>
          </div>
        </main>
      </Show>

      <Dialog open={confirmDeleteOpen()} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete bookmark?</DialogTitle>
            <DialogDescription>This removes the bookmark and its saved metadata from LiteKeep.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={deleting()} onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" loading={deleting()} onClick={() => void handleDelete()}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
