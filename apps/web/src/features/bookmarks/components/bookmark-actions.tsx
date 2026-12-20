import type { ZBookmark } from '@liteuni/litekeep-shared/schemas/bookmarks'
import type { JSX } from '@solidjs/web'
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  CheckSquare,
  Copy,
  ExternalLink,
  FileText,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Sparkles,
  SquareCheckBig,
  Star,
  Tag,
  Trash2,
  Video,
} from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { adminApi, bookmarksApi } from '@/api'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { cn } from '@/lib/cn'
import { useNavigate } from '@/router'
import {
  clearBookmarkSelection,
  isBulkSelectionMode,
  selectBookmarks,
  selectedBookmarkIds,
  setBulkSelectionMode,
  useAuthSession,
  useClientConfig,
} from '@/session'
import { setBookmarkArchivedWithUndo } from '../shared/bulk-mutations'
import { getBookmarkUrl, invalidateBookmarkQueries, showApiErrorToast } from '../shared/normalize'
import {
  BulkManageListsDialog,
  BulkTagDialog,
  DeleteBookmarkDialog,
  EditBookmarkDialog,
  ManageListsDialog,
  TextNoteEditorDialog,
} from './bookmark-dialogs'
import { BookmarkTagsModal } from './tag-list'

interface BookmarkOptionsMenuProps {
  bookmark: ZBookmark
  onDeleted?: () => void
  onUpdated?: (bookmark: ZBookmark) => void
  compact?: boolean
}

function BookmarkOptionsMenu(props: BookmarkOptionsMenuProps): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { isAdmin } = useAuthSession()
  const { config } = useClientConfig()

  const [editOpen, setEditOpen] = createSignal(false)
  const [noteOpen, setNoteOpen] = createSignal(false)
  const [tagsOpen, setTagsOpen] = createSignal(false)
  const [listsOpen, setListsOpen] = createSignal(false)
  const [deleteOpen, setDeleteOpen] = createSignal(false)

  const originalUrl = () => getBookmarkUrl(props.bookmark)

  async function handleCopyUrl(): Promise<void> {
    const url = originalUrl()
    if (url === null || url.length === 0) {
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t('toasts.bookmarks.clipboard_copied'))
    } catch {
      toast.error(t('toasts.bookmarks.clipboard_failed'))
    }
  }

  async function handleSummarize(): Promise<void> {
    try {
      await bookmarksApi.summarize(props.bookmark.id)
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function handleRetag(): Promise<void> {
    try {
      await adminApi.triggerBookmarkAction(props.bookmark.id, 'retag')
      toast.success(t('admin.admin_tools.retag_queued'))
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function handleRecrawl(): Promise<void> {
    try {
      await bookmarksApi.recrawl(props.bookmark.id)
      toast.success(t('toasts.bookmarks.refetch'))
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function handlePreserve(kind: 'fullPageArchive' | 'pdf'): Promise<void> {
    try {
      await bookmarksApi.preserveOfflineCopy(props.bookmark.id, kind)
      toast.success(kind === 'pdf' ? t('toasts.bookmarks.preserve_pdf') : t('toasts.bookmarks.full_page_archive'))
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function handlePreserveVideo(): Promise<void> {
    try {
      await bookmarksApi.preserveVideo(props.bookmark.id)
      toast.success(t('toasts.bookmarks.preserve_video'))
      invalidateBookmarkQueries()
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t('actions.more_options')}
          onClick={event => event.stopPropagation()}
          class={cn(
            'inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-surface-hover hover:text-text transition-colors',
            props.compact === true ? 'h-7 w-7' : 'h-8 w-8',
          )}
        >
          <MoreHorizontal class="h-4 w-4" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-52">
          <DropdownMenuItem onClick={() => navigate(`/reader/${props.bookmark.id}`)}>
            <BookOpen class="h-4 w-4" aria-hidden="true" />
            <span>{t('preview.reader_view')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate(`/dashboard/bookmarks/${props.bookmark.id}`)}>
            <FileText class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.preview')}</span>
          </DropdownMenuItem>
          <Show when={originalUrl()}>
            {url => (
              <>
                <DropdownMenuItem onClick={() => window.open(url(), '_blank', 'noopener,noreferrer')}>
                  <ExternalLink class="h-4 w-4" aria-hidden="true" />
                  <span>{t('actions.open_original')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleCopyUrl()}>
                  <Copy class="h-4 w-4" aria-hidden="true" />
                  <span>{t('actions.copy_link')}</span>
                </DropdownMenuItem>
              </>
            )}
          </Show>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setEditOpen(true)}>
            <Pencil class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.edit_details')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setNoteOpen(true)}>
            <FileText class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.edit_note')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setTagsOpen(true)}>
            <Tag class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.edit_tags')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setListsOpen(true)}>
            <FolderPlus class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.manage_lists')}</span>
          </DropdownMenuItem>
          <Show when={config().inference.isConfigured}>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void handleSummarize()}>
              <Sparkles class="h-4 w-4" aria-hidden="true" />
              <span>
                {props.bookmark.summary !== undefined &&
                props.bookmark.summary !== null &&
                props.bookmark.summary.length > 0
                  ? t('actions.resummarize')
                  : t('actions.summarize_with_ai')}
              </span>
            </DropdownMenuItem>
            <Show when={isAdmin()}>
              <DropdownMenuItem onClick={() => void handleRetag()}>
                <Sparkles class="h-4 w-4" aria-hidden="true" />
                <span>{t('admin.admin_tools.retag')}</span>
              </DropdownMenuItem>
            </Show>
          </Show>
          <Show when={props.bookmark.content.type === 'link'}>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void handleRecrawl()}>
              <RefreshCw class="h-4 w-4" aria-hidden="true" />
              <span>{t('actions.recrawl')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handlePreserve('fullPageArchive')}>
              <FileText class="h-4 w-4" aria-hidden="true" />
              <span>{t('actions.preserve_offline_archive')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handlePreserve('pdf')}>
              <FileText class="h-4 w-4" aria-hidden="true" />
              <span>{t('actions.preserve_as_pdf')}</span>
            </DropdownMenuItem>
            <Show when={config().crawler.videoDownloadOnDemand}>
              <DropdownMenuItem onClick={() => void handlePreserveVideo()}>
                <Video class="h-4 w-4" aria-hidden="true" />
                <span>{t('actions.preserve_video')}</span>
              </DropdownMenuItem>
            </Show>
          </Show>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onClick={() => setDeleteOpen(true)}>
            <Trash2 class="h-4 w-4" aria-hidden="true" />
            <span>{t('actions.delete')}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <EditBookmarkDialog
        bookmark={props.bookmark}
        open={editOpen()}
        onOpenChange={setEditOpen}
        onSaved={props.onUpdated}
      />
      <TextNoteEditorDialog
        bookmark={props.bookmark}
        open={noteOpen()}
        onOpenChange={setNoteOpen}
        onSaved={props.onUpdated}
      />
      <BookmarkTagsModal
        bookmarkId={props.bookmark.id}
        tags={props.bookmark.tags}
        open={tagsOpen()}
        onOpenChange={setTagsOpen}
      />
      <ManageListsDialog bookmarkId={props.bookmark.id} open={listsOpen()} onOpenChange={setListsOpen} />
      <DeleteBookmarkDialog
        bookmark={props.bookmark}
        open={deleteOpen()}
        onOpenChange={setDeleteOpen}
        onDeleted={props.onDeleted}
      />
    </>
  )
}

export function BookmarkActionBar(props: {
  bookmark: ZBookmark
  onDeleted?: () => void
  onUpdated?: (bookmark: ZBookmark) => void
  compact?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [listsOpen, setListsOpen] = createSignal(false)

  async function toggleFavorite(event: MouseEvent): Promise<void> {
    event.stopPropagation()
    try {
      const updated = await bookmarksApi.update(props.bookmark.id, {
        favourited: !props.bookmark.favourited,
      })
      invalidateBookmarkQueries()
      props.onUpdated?.(updated)
    } catch (err) {
      showApiErrorToast(err, t('common.something_went_wrong'))
    }
  }

  async function toggleArchive(event: MouseEvent): Promise<void> {
    event.stopPropagation()
    await setBookmarkArchivedWithUndo(props.bookmark.id, !props.bookmark.archived, {
      archivedToast: t('toasts.bookmarks.archived'),
      restoredToast: t('toasts.bookmarks.restored'),
      undoLabel: t('actions.undo'),
      errorFallback: t('common.something_went_wrong'),
    })
  }

  return (
    <div class="flex items-center gap-0.5" onClick={event => event.stopPropagation()}>
      <IconButton
        size={props.compact === true ? 'xs' : 'sm'}
        variant="ghost"
        label={props.bookmark.favourited ? t('actions.unfavorite') : t('actions.favorite')}
        onClick={event => void toggleFavorite(event)}
        class={props.bookmark.favourited ? 'text-warning' : undefined}
      >
        <Star class={cn('h-4 w-4', props.bookmark.favourited ? 'fill-current' : undefined)} aria-hidden="true" />
      </IconButton>

      <IconButton
        size={props.compact === true ? 'xs' : 'sm'}
        variant="ghost"
        label={props.bookmark.archived ? t('actions.unarchive') : t('actions.archive')}
        onClick={event => void toggleArchive(event)}
      >
        <Show when={props.bookmark.archived} fallback={<Archive class="h-4 w-4" aria-hidden="true" />}>
          <ArchiveRestore class="h-4 w-4" aria-hidden="true" />
        </Show>
      </IconButton>

      <Show when={props.compact !== true}>
        <IconButton
          size="sm"
          variant="ghost"
          label={t('preview.reader_view')}
          onClick={() => navigate(`/reader/${props.bookmark.id}`)}
        >
          <BookOpen class="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <IconButton size="sm" variant="ghost" label={t('actions.manage_lists')} onClick={() => setListsOpen(true)}>
          <FolderPlus class="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </Show>

      <BookmarkOptionsMenu
        bookmark={props.bookmark}
        onDeleted={props.onDeleted}
        onUpdated={props.onUpdated}
        compact={props.compact}
      />

      <Show when={props.compact !== true}>
        <ManageListsDialog bookmarkId={props.bookmark.id} open={listsOpen()} onOpenChange={setListsOpen} />
      </Show>
    </div>
  )
}

export function BulkToolbar(props: { bookmarks: ZBookmark[] }): JSX.Element {
  const { t } = useTranslation()
  const [tagsOpen, setTagsOpen] = createSignal(false)
  const [listsOpen, setListsOpen] = createSignal(false)

  const selectedBookmarks = () => {
    const selected = new Set(selectedBookmarkIds())
    return props.bookmarks.filter(item => selected.has(item.id))
  }

  const allSelected = () => props.bookmarks.length > 0 && selectedBookmarkIds().length >= props.bookmarks.length

  function toggleSelectAll(): void {
    if (allSelected()) {
      clearBookmarkSelection()
    } else {
      selectBookmarks(props.bookmarks.map(item => item.id))
    }
  }

  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant={isBulkSelectionMode() ? 'secondary' : 'outline'}
        onClick={() => setBulkSelectionMode(!isBulkSelectionMode())}
      >
        <CheckSquare class="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isBulkSelectionMode() ? t('actions.close_bulk_edit') : t('actions.bulk_edit')}</span>
      </Button>

      <Show when={isBulkSelectionMode()}>
        <Button size="sm" variant="outline" onClick={toggleSelectAll}>
          <SquareCheckBig class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{allSelected() ? t('actions.unselect_all') : t('actions.select_all')}</span>
        </Button>

        <Show when={selectedBookmarkIds().length > 0}>
          <Button size="sm" variant="outline" onClick={() => setTagsOpen(true)}>
            <Tag class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.edit_tags')}</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setListsOpen(true)}>
            <FolderPlus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('actions.add_to_list')}</span>
          </Button>
        </Show>
      </Show>

      <BulkTagDialog bookmarks={selectedBookmarks()} open={tagsOpen()} onOpenChange={setTagsOpen} />
      <BulkManageListsDialog
        bookmarkIds={selectedBookmarkIds()}
        open={listsOpen()}
        onOpenChange={setListsOpen}
        onCompleted={clearBookmarkSelection}
      />
    </div>
  )
}
