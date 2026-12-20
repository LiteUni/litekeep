import type { ApiKeyCreated, ApiKeySummary } from '@/api'
import type { ZApiKeyScope, ZApiKeyScopeAccess } from '@liteuni/litekeep-shared/schemas/api-keys'
import type { JSX } from '@solidjs/web'
import {
  API_KEY_ADMIN_SCOPE_RESOURCES,
  API_KEY_FULL_ACCESS_SCOPE,
  API_KEY_SCOPE_RESOURCES,
  getAdminApiKeyScope,
  getApiKeyScope,
} from '@liteuni/litekeep-shared/constants'
import { Key, Plus, RotateCw, Trash2 } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { apiKeysApi, createMutation, createQuery } from '@/api'
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Skeleton,
  TabContent,
  TabList,
  TabTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { formatShortDate } from '@/lib/format'
import { useAuthSession } from '@/session'
import { SettingsSection, showErrorToast } from '../components/settings-section'

type ScopeAccessChoice = 'none' | ZApiKeyScopeAccess

const standardScopeResources = API_KEY_SCOPE_RESOURCES.filter(res => (res as string) !== 'subscriptions')
const adminScopeResources = API_KEY_ADMIN_SCOPE_RESOURCES.filter(res => (res as string) !== 'subscriptions')

/**
 * API key inventory, scoped key creation, key secret reveal, regeneration, and revocation
 */
export function ApiKeysTab(): JSX.Element {
  const { t } = useTranslation()
  const { isAdmin } = useAuthSession()

  const keysQuery = createQuery({
    key: ['api-keys'] as const,
    fetcher: async () => apiKeysApi.list(),
  })

  const [createOpen, setCreateOpen] = createSignal(false)
  const [newKeyName, setNewKeyName] = createSignal('')
  const [scopeTab, setScopeTab] = createSignal<'full' | 'limited'>('full')
  const [resourceAccess, setResourceAccess] = createSignal<Record<string, ScopeAccessChoice>>({})
  const [adminAccess, setAdminAccess] = createSignal<Record<string, ScopeAccessChoice>>({})

  const [revealedKey, setRevealedKey] = createSignal<{ title: string; key: string } | null>(null)
  const [regenerateTarget, setRegenerateTarget] = createSignal<ApiKeySummary | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<ApiKeySummary | null>(null)

  const createMutationState = createMutation({
    mutationFn: async (body: { name: string; scopes?: ZApiKeyScope[] }) => apiKeysApi.create(body),
    invalidateKeys: [['api-keys']],
    onSuccess: (created: ApiKeyCreated) => {
      setCreateOpen(false)
      setNewKeyName('')
      setResourceAccess({})
      setAdminAccess({})
      setRevealedKey({ title: t('settings.api_keys.key_success'), key: created.key })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const regenerateMutation = createMutation({
    mutationFn: async (id: string) => apiKeysApi.regenerate(id),
    invalidateKeys: [['api-keys']],
    onSuccess: (regenerated: ApiKeyCreated) => {
      setRevealedKey({ title: t('settings.api_keys.key_regenerated'), key: regenerated.key })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteMutation = createMutation({
    mutationFn: async (id: string) => apiKeysApi.remove(id),
    invalidateKeys: [['api-keys']],
    onSuccess: () => {
      pushToast({ title: t('settings.api_keys.key_deleted'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const selectedScopes = createMemo<ZApiKeyScope[]>(() => {
    if (scopeTab() === 'full') {
      return [API_KEY_FULL_ACCESS_SCOPE]
    }
    const scopes: ZApiKeyScope[] = []
    const resChoices = resourceAccess()
    for (const resource of standardScopeResources) {
      const choice = resChoices[resource]
      if (choice === 'read' || choice === 'readwrite') {
        scopes.push(getApiKeyScope(resource, choice))
      }
    }
    if (isAdmin()) {
      const adminChoices = adminAccess()
      for (const resource of adminScopeResources) {
        const choice = adminChoices[resource]
        if (choice === 'read' || choice === 'readwrite') {
          scopes.push(getAdminApiKeyScope(resource, choice))
        }
      }
    }
    return scopes
  })

  function handleCreateSubmit(event: SubmitEvent): void {
    event.preventDefault()
    const trimmed = newKeyName().trim()
    if (trimmed.length === 0) {
      pushToast({ title: t('settings.api_keys.name_required'), variant: 'error' })
      return
    }
    const scopes = selectedScopes()
    if (scopes.length === 0) {
      pushToast({ title: t('settings.api_keys.scopes.choose_at_least_one'), variant: 'error' })
      return
    }
    createMutationState.mutate({ name: trimmed, scopes })
  }

  const handleConfirmRegenerate = async (): Promise<void> => {
    const target = regenerateTarget()
    if (target) {
      await regenerateMutation.mutateAsync(target.id)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.api_keys.api_keys')}
        description={t('settings.api_keys.page_description')}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('settings.api_keys.create_api_key')}
          </Button>
        }
      >
        <Show when={!keysQuery.isLoading()} fallback={<Skeleton class="h-36 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(keysQuery.data()?.keys.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Key class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.api_keys.no_keys')}
                description={t('settings.api_keys.no_keys_description')}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.name')}</TableHead>
                  <TableHead>{t('common.key')}</TableHead>
                  <TableHead>{t('settings.api_keys.scopes.scopes')}</TableHead>
                  <TableHead>{t('common.created_at')}</TableHead>
                  <TableHead>{t('common.last_used')}</TableHead>
                  <TableHead class="text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={keysQuery.data()?.keys ?? []}>
                  {apiKey => (
                    <TableRow>
                      <TableCell class="font-medium">{apiKey.name}</TableCell>
                      <TableCell>
                        <code class="rounded bg-surface-muted px-1.5 py-0.5 text-xs">{apiKey.keyStart}...</code>
                      </TableCell>
                      <TableCell>
                        <div class="flex max-w-64 flex-wrap gap-1">
                          <For each={apiKey.scopes.slice(0, 3)}>
                            {scope => <Badge variant="outline">{scope}</Badge>}
                          </For>
                          <Show when={apiKey.scopes.length > 3}>
                            <Badge variant="secondary">+{apiKey.scopes.length - 3}</Badge>
                          </Show>
                        </div>
                      </TableCell>
                      <TableCell class="text-xs text-text-muted">{formatShortDate(apiKey.createdAt)}</TableCell>
                      <TableCell class="text-xs text-text-muted">
                        {apiKey.lastUsedAt !== undefined && apiKey.lastUsedAt !== null
                          ? formatShortDate(apiKey.lastUsedAt)
                          : '-'}
                      </TableCell>
                      <TableCell class="text-end">
                        <div class="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setRegenerateTarget(apiKey)}
                            aria-label={`${t('actions.regenerate')} ${apiKey.name}`}
                          >
                            <RotateCw class="h-3.5 w-3.5" aria-hidden="true" />
                            {t('actions.regenerate')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setDeleteTarget(apiKey)}
                            aria-label={`${t('actions.delete')} ${apiKey.name}`}
                            class="text-danger hover:text-danger"
                          >
                            <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>
          </Show>
        </Show>
      </SettingsSection>

      <Dialog open={createOpen()} onOpenChange={setCreateOpen}>
        <DialogContent class="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('settings.api_keys.new_api_key')}</DialogTitle>
            <DialogDescription>{t('settings.api_keys.new_api_key_desc')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} class="mt-4 space-y-4">
            <Input
              label={t('common.name')}
              placeholder="CLI / Raycast / Mobile"
              value={newKeyName()}
              onInput={event => setNewKeyName(event.currentTarget.value)}
              required
            />

            <Tabs value={scopeTab()} onValueChange={val => setScopeTab(val === 'limited' ? 'limited' : 'full')}>
              <TabList class="grid w-full grid-cols-2">
                <TabTrigger value="full">{t('settings.api_keys.scopes.full_access.label')}</TabTrigger>
                <TabTrigger value="limited">{t('settings.api_keys.scopes.limited_scopes.label')}</TabTrigger>
              </TabList>
              <TabContent value="full">
                <Alert variant="info">{t('settings.api_keys.scopes.full_access.description')}</Alert>
              </TabContent>
              <TabContent value="limited" class="max-h-72 space-y-3 overflow-y-auto pr-1">
                <p class="text-xs text-text-muted">{t('settings.api_keys.scopes.limited_scopes.description')}</p>
                <div class="space-y-2">
                  <For each={standardScopeResources}>
                    {resource => {
                      const current = () => resourceAccess()[resource] ?? 'none'
                      return (
                        <div class="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border px-3 py-2">
                          <span class="text-sm font-medium capitalize text-text">{resource}</span>
                          <div class="inline-flex rounded-[var(--radius-sm)] bg-surface-muted p-0.5 text-xs">
                            <For each={['none', 'read', 'readwrite'] as const}>
                              {access => (
                                <button
                                  type="button"
                                  onClick={() => setResourceAccess(prev => ({ ...prev, [resource]: access }))}
                                  class={
                                    current() === access
                                      ? 'rounded-[var(--radius-sm)] bg-surface px-2 py-1 font-medium text-text shadow-2xs'
                                      : 'px-2 py-1 text-text-muted hover:text-text'
                                  }
                                >
                                  {t(`settings.api_keys.scopes.access.${access}`)}
                                </button>
                              )}
                            </For>
                          </div>
                        </div>
                      )
                    }}
                  </For>
                </div>

                <Show when={isAdmin()}>
                  <p class="pt-2 text-xs font-semibold uppercase tracking-wider text-text-muted">
                    {t('settings.api_keys.scopes.groups.administration')}
                  </p>
                  <div class="space-y-2">
                    <For each={adminScopeResources}>
                      {resource => {
                        const current = () => adminAccess()[resource] ?? 'none'
                        return (
                          <div class="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border px-3 py-2">
                            <span class="text-sm font-medium capitalize text-text">{resource}</span>
                            <div class="inline-flex rounded-[var(--radius-sm)] bg-surface-muted p-0.5 text-xs">
                              <For each={['none', 'read', 'readwrite'] as const}>
                                {access => (
                                  <button
                                    type="button"
                                    onClick={() => setAdminAccess(prev => ({ ...prev, [resource]: access }))}
                                    class={
                                      current() === access
                                        ? 'rounded-[var(--radius-sm)] bg-surface px-2 py-1 font-medium text-text shadow-2xs'
                                        : 'px-2 py-1 text-text-muted hover:text-text'
                                    }
                                  >
                                    {t(`settings.api_keys.scopes.access.${access}`)}
                                  </button>
                                )}
                              </For>
                            </div>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </Show>
              </TabContent>
            </Tabs>

            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createMutationState.isPending()}>
                {t('actions.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={revealedKey() !== null} onOpenChange={open => !open && setRevealedKey(null)}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>{revealedKey()?.title}</DialogTitle>
            <DialogDescription>{t('settings.api_keys.key_shown_once')}</DialogDescription>
          </DialogHeader>
          <div class="mt-4 space-y-3">
            <Alert variant="warning">{t('settings.api_keys.key_success_please_copy')}</Alert>
            <div class="flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-surface-muted px-3 py-2">
              <code class="min-w-0 flex-1 overflow-x-auto font-mono text-xs text-text">{revealedKey()?.key}</code>
              <CopyButton value={revealedKey()?.key ?? ''} size="xs" />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setRevealedKey(null)}>{t('actions.close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={regenerateTarget() !== null}
        onOpenChange={open => !open && setRegenerateTarget(null)}
        title={t('settings.api_keys.regenerate_api_key')}
        description={t('settings.api_keys.regenerate_confirmation', {
          name: regenerateTarget()?.name ?? '',
        })}
        confirmLabel={t('actions.regenerate')}
        onConfirm={handleConfirmRegenerate}
      />

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('settings.api_keys.delete_title')}
        description={t('settings.api_keys.delete_description', { name: deleteTarget()?.name ?? '' })}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDelete}
      />
    </div>
  )
}
