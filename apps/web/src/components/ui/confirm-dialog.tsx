import type { JSX } from '@solidjs/web'
import { createSignal } from 'solid-js'
import { useTranslation } from '@/i18n/i18n'
import { Button } from './button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog'

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void | Promise<unknown>
  children?: JSX.Element
}

export function ConfirmDialog(props: ConfirmDialogProps): JSX.Element {
  const { t } = useTranslation()
  const [submitting, setSubmitting] = createSignal(false)

  async function handleConfirm(): Promise<void> {
    if (submitting()) {
      return
    }
    setSubmitting(true)
    try {
      await props.onConfirm()
      props.onOpenChange(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description !== undefined && props.description.length > 0 && (
            <DialogDescription>{props.description}</DialogDescription>
          )}
        </DialogHeader>
        {props.children}
        <DialogFooter>
          <Button variant="outline" disabled={submitting()} onClick={() => props.onOpenChange(false)}>
            {props.cancelLabel ?? t('actions.cancel')}
          </Button>
          <Button
            variant={props.destructive === true ? 'danger' : 'primary'}
            loading={submitting()}
            onClick={() => void handleConfirm()}
          >
            {props.confirmLabel ?? t('actions.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
