import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library'
import { createSignal, flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActionButton,
  Avatar,
  Button,
  Checkbox,
  CommandPalette,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FileDropzone,
  IconButton,
  MarkdownEditor,
  MarkdownView,
  PasswordInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Switch,
  TabContent,
  TabList,
  Tabs,
  TabTrigger,
  toast,
  Toaster,
} from '@/components/ui'
import { I18nProvider } from '@/i18n/i18n'

afterEach(() => {
  toast.dismiss()
  cleanup()
})

function stubProperty(target: object, key: string, descriptor: PropertyDescriptor): () => void {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, ...descriptor })
  return () => {
    if (original) {
      Object.defineProperty(target, key, original)
    } else {
      Reflect.deleteProperty(target, key)
    }
  }
}

describe('ui primitives', () => {
  it('handles async ActionButton loading and prevents duplicate invocations', async () => {
    let resolveTask!: () => void
    const onClick = vi.fn(
      async () =>
        new Promise<void>(resolve => {
          resolveTask = resolve
        }),
    )

    render(() => <ActionButton onClick={onClick}>Save item</ActionButton>)
    const button = screen.getByRole('button', { name: 'Save item' })
    fireEvent.click(button)
    flush()

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('aria-busy')).toBe('true')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)

    resolveTask()
    await waitFor(() => {
      expect(button.getAttribute('aria-busy')).toBeNull()
    })
  })

  it('toggles password visibility and form switches', () => {
    const onSwitch = vi.fn()
    const onCheck = vi.fn()

    render(() => (
      <I18nProvider>
        <PasswordInput label="Secret" value="hunter2" />
        <Switch label="Auto tag" checked={false} onChange={onSwitch} />
        <Checkbox label="Select item" checked={false} onChange={onCheck} />
        <Button variant="secondary">Plain</Button>
      </I18nProvider>
    ))

    const input = screen.getByLabelText('Secret')
    expect(input.getAttribute('type')).toBe('password')

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
    flush()
    expect(input.getAttribute('type')).toBe('text')

    fireEvent.click(screen.getByRole('switch', { name: 'Auto tag' }))
    expect(onSwitch).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select item' }))
    expect(onCheck).toHaveBeenCalledWith(true)
  })

  it('navigates tabs with clicks and arrow keys', () => {
    render(() => (
      <Tabs defaultValue="write">
        <TabList>
          <TabTrigger value="write">Write</TabTrigger>
          <TabTrigger value="preview">Preview</TabTrigger>
        </TabList>
        <TabContent value="write">Editor area</TabContent>
        <TabContent value="preview">Preview area</TabContent>
      </Tabs>
    ))

    expect(screen.getByText('Editor area')).toBeTruthy()
    expect(screen.queryByText('Preview area')).toBeNull()

    const writeTab = screen.getByRole('tab', { name: 'Write' })
    writeTab.focus()
    fireEvent.keyDown(writeTab, { key: 'ArrowRight' })
    flush()

    expect(screen.getByText('Preview area')).toBeTruthy()
    expect(screen.queryByText('Editor area')).toBeNull()
  })

  it('confirms async actions in ConfirmDialog and opens DropdownMenu', async () => {
    const [open, setOpen] = createSignal(true)
    const onConfirm = vi.fn(async () => Promise.resolve())
    const onSelectItem = vi.fn()

    render(() => (
      <I18nProvider>
        <ConfirmDialog
          open={open()}
          onOpenChange={setOpen}
          title="Delete bookmark?"
          description="This cannot be undone"
          destructive
          onConfirm={onConfirm}
        />
        <DropdownMenu>
          <DropdownMenuTrigger>More</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={onSelectItem}>Archive</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </I18nProvider>
    ))

    expect(screen.getByText('Delete bookmark?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Delete bookmark?')).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    flush()
    const item = screen.getByRole('menuitem', { name: 'Archive' })
    fireEvent.click(item)
    expect(onSelectItem).toHaveBeenCalledTimes(1)
  })

  it('sanitizes unsafe html in MarkdownView and supports CommandPalette and Toaster', () => {
    const onSelect = vi.fn()
    const [paletteOpen, setPaletteOpen] = createSignal(true)

    render(() => (
      <I18nProvider>
        <MarkdownView content={'# Safe Heading\n<script>window.__xss=1</script><img src=x onerror="alert(1)">'} />
        <CommandPalette
          open={paletteOpen()}
          onOpenChange={setPaletteOpen}
          items={[
            { id: '1', label: 'All bookmarks', onSelect },
            { id: '2', label: 'Settings', onSelect: vi.fn() },
          ]}
        />
        <Toaster />
      </I18nProvider>
    ))

    expect(screen.getByRole('heading', { name: 'Safe Heading' })).toBeTruthy()
    expect(document.querySelector('script')).toBeNull()
    const img = document.querySelector('img')
    expect(img?.getAttribute('onerror')).toBeNull()

    const searchInput = screen.getByRole('combobox')
    fireEvent.input(searchInput, { target: { value: 'All' } })
    flush()
    fireEvent.keyDown(searchInput, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledTimes(1)

    toast.success('Saved bookmark')
    flush()
    expect(screen.getByText('Saved bookmark')).toBeTruthy()
  })

  it('handles Select changes, Popover toggle, MarkdownEditor preview, and FileDropzone validation', async () => {
    const onSelect = vi.fn()
    const onFiles = vi.fn()
    const onFileError = vi.fn()
    const [note, setNote] = createSignal('hello')

    render(() => (
      <I18nProvider>
        <Select
          label="Sort"
          value="newest"
          options={[
            { value: 'newest', label: 'Newest' },
            { value: 'oldest', label: 'Oldest' },
          ]}
          onChange={event => {
            onSelect(event.currentTarget.value)
          }}
        />
        <Popover>
          <PopoverTrigger>Open filters</PopoverTrigger>
          <PopoverContent>Filter panel</PopoverContent>
        </Popover>
        <MarkdownEditor value={note()} onChange={setNote} />
        <FileDropzone label="Drop asset" maxSizeBytes={10} onFiles={onFiles} onError={onFileError} />
      </I18nProvider>
    ))

    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'oldest' } })
    expect(onSelect).toHaveBeenCalledWith('oldest')

    fireEvent.click(screen.getByRole('button', { name: 'Open filters' }))
    flush()
    const panel = screen.getByText('Filter panel')
    expect(panel).toBeTruthy()
    await waitFor(() => {
      expect(panel.style.position).toBe('fixed')
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }))
    flush()
    expect(screen.getByText('hello')).toBeTruthy()

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const smallFile = new File(['ok'], 'small.txt', { type: 'text/plain' })
    const bigFile = new File(['0123456789abcdef'], 'big.txt', { type: 'text/plain' })
    fireEvent.change(fileInput, { target: { files: [smallFile, bigFile] } })
    expect(onFiles).toHaveBeenCalledWith([smallFile])
    expect(onFileError).toHaveBeenCalledWith(expect.stringContaining('big.txt'))
  })

  it('keeps IconButton free of text-button padding and calls showModal only after DOM connection', async () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      if (!this.isConnected) {
        throw new DOMException('Not connected', 'InvalidStateError')
      }
      this.setAttribute('open', '')
    })
    const closeSpy = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
    const restore = [
      stubProperty(HTMLDialogElement.prototype, 'showModal', { value: showModalSpy }),
      stubProperty(HTMLDialogElement.prototype, 'close', { value: closeSpy }),
    ]

    try {
      const [open, setOpen] = createSignal(false)
      render(() => (
        <I18nProvider>
          <IconButton label="Compact action" size="sm">
            <span>I</span>
          </IconButton>
          <Dialog defaultOpen>
            <DialogContent>
              <DialogTitle>Initially open</DialogTitle>
            </DialogContent>
          </Dialog>
          <Dialog open={open()} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Connected modal</DialogTitle>
            </DialogContent>
          </Dialog>
        </I18nProvider>
      ))

      const iconBtn = screen.getByRole('button', { name: 'Compact action' })
      expect(iconBtn.classList.contains('px-4')).toBe(false)
      expect(iconBtn.classList.contains('p-0')).toBe(true)
      expect(iconBtn.classList.contains('shrink-0')).toBe(true)
      expect(iconBtn.classList.contains('w-8')).toBe(true)

      await waitFor(() => {
        expect(showModalSpy).toHaveBeenCalledTimes(1)
      })

      setOpen(true)
      flush()
      await waitFor(() => {
        expect(showModalSpy).toHaveBeenCalledTimes(2)
      })
      const dialogs = document.querySelectorAll('dialog')
      expect(dialogs).toHaveLength(2)
      expect(Array.from(dialogs).every(dialog => dialog.hasAttribute('open'))).toBe(true)
    } finally {
      for (const reset of restore) {
        reset()
      }
    }
  })

  it('constrains tall DropdownMenu height within viewport bounds', async () => {
    const restore = [
      stubProperty(document.documentElement, 'clientWidth', { value: 1280 }),
      stubProperty(document.documentElement, 'clientHeight', { value: 800 }),
      stubProperty(HTMLElement.prototype, 'offsetWidth', {
        get(this: HTMLElement) {
          return this.getAttribute('role') === 'menu' ? 208 : 33
        },
      }),
      stubProperty(HTMLElement.prototype, 'offsetHeight', {
        get(this: HTMLElement) {
          if (this.getAttribute('role') === 'menu') {
            const max = Number.parseFloat(this.style.maxHeight)
            return Number.isFinite(max) ? Math.min(421, max) : 421
          }
          return 28
        },
      }),
      stubProperty(HTMLElement.prototype, 'getBoundingClientRect', {
        value(this: HTMLElement) {
          if (this.getAttribute('role') === 'menu') {
            return DOMRect.fromRect({ x: 1033, y: 420, width: 208, height: this.offsetHeight })
          }
          return DOMRect.fromRect({ x: 1208, y: 386, width: 33, height: 28 })
        },
      }),
    ]

    try {
      render(() => (
        <DropdownMenu>
          <DropdownMenuTrigger>More options</DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem>Edit</DropdownMenuItem>
            <DropdownMenuItem>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ))

      fireEvent.click(screen.getByRole('button', { name: 'More options' }))
      flush()
      const menu = document.querySelector('[role="menu"]') as HTMLElement

      await waitFor(() => {
        const top = Number.parseFloat(menu.style.top)
        const maxHeight = Number.parseFloat(menu.style.maxHeight)
        expect(menu.style.position).toBe('fixed')
        expect(top).toBeGreaterThanOrEqual(8)
        expect(maxHeight).toBeGreaterThan(0)
        expect(maxHeight).toBeLessThan(421)
        expect(top + maxHeight).toBeLessThanOrEqual(792)
      })
    } finally {
      for (const reset of restore) {
        reset()
      }
    }
  })

  it('resolves bare avatar asset IDs and resets error fallback when src changes', () => {
    const [src, setSrc] = createSignal<string | null>('asset_123')
    render(() => <Avatar src={src()} name="mzwing" />)

    const firstImg = document.querySelector('img') as HTMLImageElement
    expect(firstImg.getAttribute('src')).toBe('/api/assets/asset_123')

    fireEvent.error(firstImg)
    flush()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('MZ')).toBeTruthy()

    setSrc('asset_456')
    flush()
    const nextImg = document.querySelector('img') as HTMLImageElement
    expect(nextImg.getAttribute('src')).toBe('/api/assets/asset_456')
  })

  it('initializes Select value to a non-first option on mount', () => {
    render(() => (
      <Select
        label="Order"
        value="oldest"
        options={[
          { value: 'newest', label: 'Newest' },
          { value: 'oldest', label: 'Oldest' },
        ]}
      />
    ))

    const select = screen.getByLabelText<HTMLSelectElement>('Order')
    expect(select.value).toBe('oldest')
  })
})
