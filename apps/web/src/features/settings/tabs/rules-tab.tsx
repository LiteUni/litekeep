import type {
  RuleEngineAction,
  RuleEngineCondition,
  RuleEngineRule,
  RuleEngineRuleEvent,
} from '@liteuni/litekeep-shared/schemas/rules'
import type { JSX } from '@solidjs/web'
import { Plus, Trash2, Workflow } from '@lucide/solid'
import { For, Show, createSignal } from 'solid-js'
import { createMutation, createQuery, feedsApi, listsApi, rulesApi, tagsApi } from '@/api'
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Switch,
  Textarea,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

const eventTypes: RuleEngineRuleEvent['type'][] = [
  'bookmarkAdded',
  'tagAdded',
  'tagRemoved',
  'addedToList',
  'removedFromList',
  'favourited',
  'archived',
]

const conditionTypes: RuleEngineCondition['type'][] = [
  'alwaysTrue',
  'urlContains',
  'urlDoesNotContain',
  'titleContains',
  'titleDoesNotContain',
  'importedFromFeed',
  'bookmarkTypeIs',
  'bookmarkSourceIs',
  'hasTag',
  'isFavourited',
  'isArchived',
  'and',
  'or',
]

const actionTypes: RuleEngineAction['type'][] = [
  'addTag',
  'removeTag',
  'addToList',
  'removeFromList',
  'downloadFullPageArchive',
  'favouriteBookmark',
  'archiveBookmark',
]

const eventLabelKey: Record<RuleEngineRuleEvent['type'], string> = {
  bookmarkAdded: 'bookmark_added',
  tagAdded: 'tag_added',
  tagRemoved: 'tag_removed',
  addedToList: 'added_to_list',
  removedFromList: 'removed_from_list',
  favourited: 'favourited',
  archived: 'archived',
}

const conditionLabelKey: Record<RuleEngineCondition['type'], string> = {
  alwaysTrue: 'always',
  urlContains: 'url_contains',
  urlDoesNotContain: 'url_does_not_contain',
  titleContains: 'title_contains',
  titleDoesNotContain: 'title_does_not_contain',
  importedFromFeed: 'imported_from_feed',
  bookmarkTypeIs: 'bookmark_type_is',
  bookmarkSourceIs: 'bookmark_source_is',
  hasTag: 'has_tag',
  isFavourited: 'is_favourited',
  isArchived: 'is_archived',
  and: 'and',
  or: 'or',
}

const actionLabelKey: Record<RuleEngineAction['type'], string> = {
  addTag: 'add_tag',
  removeTag: 'remove_tag',
  addToList: 'add_to_list',
  removeFromList: 'remove_from_list',
  downloadFullPageArchive: 'download_full_page_archive',
  favouriteBookmark: 'favourite_bookmark',
  archiveBookmark: 'archive_bookmark',
}

function defaultEventForType(type: RuleEngineRuleEvent['type']): RuleEngineRuleEvent {
  switch (type) {
    case 'tagAdded':
      return { type: 'tagAdded', tagId: '' }
    case 'tagRemoved':
      return { type: 'tagRemoved', tagId: '' }
    case 'addedToList':
      return { type: 'addedToList', listIds: [] }
    case 'removedFromList':
      return { type: 'removedFromList', listIds: [] }
    case 'bookmarkAdded':
      return { type: 'bookmarkAdded' }
    case 'favourited':
      return { type: 'favourited' }
    case 'archived':
      return { type: 'archived' }
  }
}

function defaultConditionForType(type: RuleEngineCondition['type']): RuleEngineCondition {
  switch (type) {
    case 'urlContains':
    case 'urlDoesNotContain':
    case 'titleContains':
    case 'titleDoesNotContain':
      return { type, str: '' }
    case 'importedFromFeed':
      return { type, feedId: '' }
    case 'bookmarkTypeIs':
      return { type, bookmarkType: 'link' }
    case 'bookmarkSourceIs':
      return { type, source: 'extension' }
    case 'hasTag':
      return { type, tagId: '' }
    case 'and':
    case 'or':
      return { type, conditions: [{ type: 'alwaysTrue' }] }
    case 'alwaysTrue':
    case 'isFavourited':
    case 'isArchived':
      return { type }
  }
}

function defaultActionForType(type: RuleEngineAction['type']): RuleEngineAction {
  switch (type) {
    case 'addTag':
    case 'removeTag':
      return { type, tagId: '' }
    case 'addToList':
    case 'removeFromList':
      return { type, listId: '' }
    case 'downloadFullPageArchive':
    case 'favouriteBookmark':
    case 'archiveBookmark':
      return { type }
  }
}

interface ConditionEditorProps {
  condition: RuleEngineCondition
  onChange: (next: RuleEngineCondition) => void
  tags: { id: string; name: string }[]
  lists: { id: string; name: string }[]
  feeds: { id: string; name: string }[]
}

function ConditionBuilder(props: ConditionEditorProps): JSX.Element {
  const { t } = useTranslation()

  return (
    <div class="space-y-2 rounded-[var(--radius-md)] border border-border bg-surface-muted/40 p-3">
      <div class="flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('settings.rules.if')}
          value={props.condition.type}
          options={conditionTypes.map(type => ({
            value: type,
            label: t(`settings.rules.conditions_types.${conditionLabelKey[type]}`),
          }))}
          onChange={event =>
            props.onChange(defaultConditionForType(event.currentTarget.value as RuleEngineCondition['type']))
          }
          class="min-w-48"
        />

        <Show
          when={
            props.condition.type === 'urlContains' ||
            props.condition.type === 'urlDoesNotContain' ||
            props.condition.type === 'titleContains' ||
            props.condition.type === 'titleDoesNotContain'
          }
        >
          <Input
            value={(props.condition as { str: string }).str}
            placeholder="Substring match..."
            onInput={event =>
              props.onChange({
                ...(props.condition as { type: 'urlContains' }),
                str: event.currentTarget.value,
              })
            }
            containerClass="min-w-48 flex-1"
          />
        </Show>

        <Show when={props.condition.type === 'hasTag'}>
          <Select
            value={(props.condition as { tagId: string }).tagId}
            placeholder="Select tag"
            options={props.tags.map(tag => ({ value: tag.id, label: tag.name }))}
            onChange={event => props.onChange({ type: 'hasTag', tagId: event.currentTarget.value })}
            containerClass="min-w-40 flex-1"
          />
        </Show>

        <Show when={props.condition.type === 'importedFromFeed'}>
          <Select
            value={(props.condition as { feedId: string }).feedId}
            placeholder="Select feed"
            options={props.feeds.map(feed => ({ value: feed.id, label: feed.name }))}
            onChange={event => props.onChange({ type: 'importedFromFeed', feedId: event.currentTarget.value })}
            containerClass="min-w-40 flex-1"
          />
        </Show>

        <Show when={props.condition.type === 'bookmarkTypeIs'}>
          <Select
            value={(props.condition as { bookmarkType: 'link' | 'text' | 'asset' }).bookmarkType}
            options={[
              { value: 'link', label: 'Link' },
              { value: 'text', label: 'Text' },
              { value: 'asset', label: 'Media / Asset' },
            ]}
            onChange={event =>
              props.onChange({
                type: 'bookmarkTypeIs',
                bookmarkType: event.currentTarget.value as 'link' | 'text' | 'asset',
              })
            }
            containerClass="min-w-40"
          />
        </Show>

        <Show when={props.condition.type === 'bookmarkSourceIs'}>
          <Select
            value={(props.condition as { source: string }).source}
            options={[
              { value: 'web', label: 'Web' },
              { value: 'extension', label: 'Extension' },
              { value: 'cli', label: 'CLI' },
              { value: 'mobile', label: 'Mobile' },
              { value: 'api', label: 'API' },
              { value: 'rss', label: 'RSS' },
              { value: 'import', label: 'Import' },
            ]}
            onChange={event =>
              props.onChange({
                type: 'bookmarkSourceIs',
                source: event.currentTarget.value as 'web',
              })
            }
            containerClass="min-w-40"
          />
        </Show>
      </div>

      <Show when={props.condition.type === 'and' || props.condition.type === 'or'}>
        {(() => {
          const composite = () => props.condition as { type: 'and' | 'or'; conditions: RuleEngineCondition[] }
          return (
            <div class="space-y-2 border-s-2 border-border-strong ps-3">
              <For each={composite().conditions}>
                {(child, index) => (
                  <div class="flex items-start gap-2">
                    <div class="min-w-0 flex-1">
                      <ConditionBuilder
                        condition={child}
                        onChange={updated => {
                          const next = composite().conditions.map((c, idx) => (idx === index() ? updated : c))
                          props.onChange({ type: composite().type, conditions: next })
                        }}
                        tags={props.tags}
                        lists={props.lists}
                        feeds={props.feeds}
                      />
                    </div>
                    <Show when={composite().conditions.length > 1}>
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={t('actions.remove')}
                        onClick={() => {
                          const next = composite().conditions.filter((_, idx) => idx !== index())
                          props.onChange({ type: composite().type, conditions: next })
                        }}
                      >
                        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  props.onChange({
                    type: composite().type,
                    conditions: [...composite().conditions, { type: 'alwaysTrue' }],
                  })
                }
              >
                <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                {t('settings.rules.add_condition')}
              </Button>
            </div>
          )
        })()}
      </Show>
    </div>
  )
}

/**
 * Rule engine management list with visual event, condition, and action builder dialog
 */
export function RulesTab(): JSX.Element {
  const { t } = useTranslation()

  const rulesQuery = createQuery({ key: ['rules'] as const, fetcher: async () => rulesApi.list() })
  const tagsQuery = createQuery({ key: ['tags', 'rules'] as const, fetcher: async () => tagsApi.list({ limit: 500 }) })
  const listsQuery = createQuery({ key: ['lists', 'rules'] as const, fetcher: async () => listsApi.list() })
  const feedsQuery = createQuery({ key: ['feeds', 'rules'] as const, fetcher: async () => feedsApi.list() })

  const [editorOpen, setEditorOpen] = createSignal(false)
  const [editingRuleId, setEditingRuleId] = createSignal<string | null>(null)
  const [draftName, setDraftName] = createSignal('')
  const [draftDesc, setDraftDesc] = createSignal('')
  const [draftEnabled, setDraftEnabled] = createSignal(true)
  const [draftEvent, setDraftEvent] = createSignal<RuleEngineRuleEvent>({ type: 'bookmarkAdded' })
  const [draftCondition, setDraftCondition] = createSignal<RuleEngineCondition>({ type: 'alwaysTrue' })
  const [draftActions, setDraftActions] = createSignal<RuleEngineAction[]>([{ type: 'favouriteBookmark' }])
  const [deleteTarget, setDeleteTarget] = createSignal<RuleEngineRule | null>(null)

  const createMutationState = createMutation({
    mutationFn: async (body: Omit<RuleEngineRule, 'id'>) => rulesApi.create(body),
    invalidateKeys: [['rules']],
    onSuccess: () => {
      setEditorOpen(false)
      pushToast({ title: t('settings.rules.rule_has_been_created'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const updateMutation = createMutation({
    mutationFn: async (input: { id: string; body: Partial<RuleEngineRule> }) => rulesApi.update(input.id, input.body),
    invalidateKeys: [['rules']],
    onSuccess: () => {
      setEditorOpen(false)
      pushToast({ title: t('settings.rules.rule_has_been_updated'), variant: 'success' })
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deleteMutation = createMutation({
    mutationFn: async (id: string) => rulesApi.remove(id),
    invalidateKeys: [['rules']],
    onSuccess: () => showSuccessToast(t('settings.rules.rule_has_been_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const handleConfirmDeleteRule = async (): Promise<void> => {
    const target = deleteTarget()
    if (target) {
      await deleteMutation.mutateAsync(target.id)
    }
  }

  function openNewRule(): void {
    setEditingRuleId(null)
    setDraftName(t('settings.rules.default_rule_name'))
    setDraftDesc('')
    setDraftEnabled(true)
    setDraftEvent({ type: 'bookmarkAdded' })
    setDraftCondition({ type: 'alwaysTrue' })
    setDraftActions([{ type: 'favouriteBookmark' }])
    setEditorOpen(true)
  }

  function openEditRule(rule: RuleEngineRule): void {
    setEditingRuleId(rule.id)
    setDraftName(rule.name)
    setDraftDesc(rule.description ?? '')
    setDraftEnabled(rule.enabled)
    setDraftEvent(rule.event)
    setDraftCondition(rule.condition)
    setDraftActions(rule.actions)
    setEditorOpen(true)
  }

  function handleSaveRule(event: SubmitEvent): void {
    event.preventDefault()
    const payload: Omit<RuleEngineRule, 'id'> = {
      name: draftName().trim() || t('settings.rules.default_rule_name'),
      description: draftDesc().trim() || null,
      enabled: draftEnabled(),
      event: draftEvent(),
      condition: draftCondition(),
      actions: draftActions(),
    }
    const existingId = editingRuleId()
    if (existingId === null) {
      createMutationState.mutate(payload)
    } else {
      updateMutation.mutate({ id: existingId, body: payload })
    }
  }

  const tags = () => tagsQuery.data()?.tags ?? []
  const lists = () => (listsQuery.data()?.lists ?? []).filter(l => l.type === 'manual')
  const feeds = () => feedsQuery.data()?.feeds ?? []

  return (
    <div class="space-y-6">
      <SettingsSection
        title={t('settings.rules.rules')}
        description={t('settings.rules.description')}
        actions={
          <Button size="sm" onClick={openNewRule}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('settings.rules.ceate_rule')}
          </Button>
        }
      >
        <Show when={!rulesQuery.isLoading()} fallback={<Skeleton class="h-32 rounded-[var(--radius-lg)]" />}>
          <Show
            when={(rulesQuery.data()?.rules.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Workflow class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.rules.no_rules_created_yet')}
                action={
                  <Button size="sm" onClick={openNewRule}>
                    {t('settings.rules.create_your_first_rule')}
                  </Button>
                }
              />
            }
          >
            <div class="space-y-3">
              <For each={rulesQuery.data()?.rules ?? []}>
                {rule => (
                  <div class="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <p class="font-medium text-text">{rule.name}</p>
                        <Badge variant="outline">
                          {t(`settings.rules.events_types.${eventLabelKey[rule.event.type]}`)}
                        </Badge>
                        <Badge variant="secondary">{rule.actions.length} action(s)</Badge>
                      </div>
                      <Show when={rule.description}>{desc => <p class="text-xs text-text-muted">{desc()}</p>}</Show>
                    </div>
                    <div class="flex shrink-0 items-center gap-3">
                      <Switch
                        aria-label={t('settings.rules.rule_enabled_toggle', { name: rule.name })}
                        checked={rule.enabled}
                        onChange={enabled => updateMutation.mutate({ id: rule.id, body: { enabled } })}
                      />
                      <Button variant="outline" size="xs" onClick={() => openEditRule(rule)}>
                        {t('actions.edit')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={t('settings.rules.delete_rule')}
                        onClick={() => setDeleteTarget(rule)}
                        class="text-danger hover:text-danger"
                      >
                        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </SettingsSection>

      <Dialog open={editorOpen()} onOpenChange={setEditorOpen}>
        <DialogContent class="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingRuleId() === null ? t('settings.rules.ceate_rule') : t('settings.rules.edit_rule')}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveRule} class="mt-4 max-h-[75vh] space-y-4 overflow-y-auto pr-1">
            <div class="grid gap-3 sm:grid-cols-2">
              <Input
                label={t('settings.rules.rule_name')}
                placeholder={t('settings.rules.enter_rule_name')}
                value={draftName()}
                onInput={event => setDraftName(event.currentTarget.value)}
                required
              />
              <div class="flex items-end pb-1">
                <Switch
                  label={t('settings.rules.rule_enabled')}
                  checked={draftEnabled()}
                  onChange={setDraftEnabled}
                  containerClass="w-full"
                />
              </div>
            </div>

            <Textarea
              label={t('common.description')}
              placeholder={t('settings.rules.describe_what_this_rule_does')}
              value={draftDesc()}
              onInput={event => setDraftDesc(event.currentTarget.value)}
              class="min-h-16"
            />

            <div class="space-y-2">
              <p class="text-sm font-medium text-text">{t('settings.rules.whenever')}</p>
              <div class="flex flex-wrap items-center gap-2">
                <Select
                  aria-label={t('settings.rules.whenever')}
                  value={draftEvent().type}
                  options={eventTypes.map(type => ({
                    value: type,
                    label: t(`settings.rules.events_types.${eventLabelKey[type]}`),
                  }))}
                  onChange={event =>
                    setDraftEvent(defaultEventForType(event.currentTarget.value as RuleEngineRuleEvent['type']))
                  }
                  class="min-w-52"
                />
                <Show when={draftEvent().type === 'tagAdded' || draftEvent().type === 'tagRemoved'}>
                  <Select
                    value={(draftEvent() as { tagId: string }).tagId}
                    placeholder="Select tag"
                    options={tags().map(tag => ({ value: tag.id, label: tag.name }))}
                    onChange={event => {
                      const tagId = event.currentTarget.value
                      setDraftEvent(
                        draftEvent().type === 'tagAdded' ? { type: 'tagAdded', tagId } : { type: 'tagRemoved', tagId },
                      )
                    }}
                    class="min-w-44"
                  />
                </Show>
                <Show when={draftEvent().type === 'addedToList' || draftEvent().type === 'removedFromList'}>
                  <Select
                    value={(draftEvent() as { listIds: string[] }).listIds[0] ?? ''}
                    placeholder="Select list"
                    options={lists().map(list => ({ value: list.id, label: list.name }))}
                    onChange={event => {
                      const listIds = event.currentTarget.value.length > 0 ? [event.currentTarget.value] : []
                      setDraftEvent(
                        draftEvent().type === 'addedToList'
                          ? { type: 'addedToList', listIds }
                          : { type: 'removedFromList', listIds },
                      )
                    }}
                    class="min-w-44"
                  />
                </Show>
              </div>
            </div>

            <div class="space-y-2">
              <p class="text-sm font-medium text-text">{t('settings.rules.if')}</p>
              <ConditionBuilder
                condition={draftCondition()}
                onChange={setDraftCondition}
                tags={tags()}
                lists={lists()}
                feeds={feeds()}
              />
            </div>

            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <p class="text-sm font-medium text-text">Then</p>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setDraftActions(prev => [...prev, { type: 'favouriteBookmark' }])}
                >
                  <Plus class="h-3.5 w-3.5" aria-hidden="true" />
                  {t('settings.rules.add_action')}
                </Button>
              </div>
              <div class="space-y-2">
                <For each={draftActions()}>
                  {(act, index) => (
                    <div class="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-border p-2.5">
                      <Select
                        value={act.type}
                        options={actionTypes.map(type => ({
                          value: type,
                          label: t(`settings.rules.actions_types.${actionLabelKey[type]}`),
                        }))}
                        onChange={event => {
                          const next = defaultActionForType(event.currentTarget.value as RuleEngineAction['type'])
                          setDraftActions(prev => prev.map((item, idx) => (idx === index() ? next : item)))
                        }}
                        class="min-w-48"
                      />
                      <Show when={act.type === 'addTag' || act.type === 'removeTag'}>
                        <Select
                          value={(act as { tagId: string }).tagId}
                          placeholder="Select tag"
                          options={tags().map(tag => ({ value: tag.id, label: tag.name }))}
                          onChange={event => {
                            const updated: RuleEngineAction = {
                              type: act.type as 'addTag' | 'removeTag',
                              tagId: event.currentTarget.value,
                            }
                            setDraftActions(prev => prev.map((item, idx) => (idx === index() ? updated : item)))
                          }}
                          containerClass="min-w-40 flex-1"
                        />
                      </Show>
                      <Show when={act.type === 'addToList' || act.type === 'removeFromList'}>
                        <Select
                          value={(act as { listId: string }).listId}
                          placeholder="Select list"
                          options={lists().map(list => ({ value: list.id, label: list.name }))}
                          onChange={event => {
                            const updated: RuleEngineAction = {
                              type: act.type as 'addToList' | 'removeFromList',
                              listId: event.currentTarget.value,
                            }
                            setDraftActions(prev => prev.map((item, idx) => (idx === index() ? updated : item)))
                          }}
                          containerClass="min-w-40 flex-1"
                        />
                      </Show>
                      <Show when={draftActions().length > 1}>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setDraftActions(prev => prev.filter((_, idx) => idx !== index()))}
                        >
                          <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setEditorOpen(false)}>
                {t('actions.cancel')}
              </Button>
              <Button type="submit" loading={createMutationState.isPending() || updateMutation.isPending()}>
                {t('settings.rules.save_rule')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget() !== null}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={t('settings.rules.delete_rule')}
        description={t('settings.rules.delete_rule_confirmation')}
        confirmLabel={t('actions.delete')}
        destructive
        onConfirm={handleConfirmDeleteRule}
      />
    </div>
  )
}
