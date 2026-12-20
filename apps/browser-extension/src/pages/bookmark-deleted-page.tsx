import { CheckCircle2, RotateCw } from '@lucide/solid'
import { useNavigate } from '@solidjs/router'
import { PopupHeader } from '../components/popup-header'
import { StatusMessage } from '../components/status-message'
import { Button } from '../components/ui/button'

/**
 * Confirmation screen shown after deleting a bookmark from the popup
 */
export function BookmarkDeletedPage() {
  const navigate = useNavigate()

  return (
    <div class="flex flex-1 flex-col">
      <PopupHeader />
      <StatusMessage
        icon={<CheckCircle2 class="size-5 text-[var(--success)]" />}
        title="Bookmark deleted"
        description="This page was removed from your LiteKeep library."
        actions={
          <>
            <Button size="sm" onClick={() => navigate('/', { replace: true })}>
              <RotateCw class="size-3.5" />
              Save again
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.close()}>
              Close
            </Button>
          </>
        }
      />
    </div>
  )
}
