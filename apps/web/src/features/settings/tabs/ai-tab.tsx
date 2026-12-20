import type { ZPrompt } from '@liteuni/litekeep-shared/schemas/prompts'
import type { ZTagStyle } from '@liteuni/litekeep-shared/schemas/users'
import type { JSX } from '@solidjs/web'
import {
  buildImagePrompt,
  buildSummaryPromptUntruncated,
  buildTextPromptUntruncated,
} from '@liteuni/litekeep-shared/inference/prompts'
import { langNameMappings } from '@liteuni/litekeep-shared/langs'
import { Plus, Sparkles, Trash2 } from '@lucide/solid'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { createMutation, createQuery, promptsApi, tagsApi } from '@/api'
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Switch,
  TabContent,
  TabList,
  TabTrigger,
  Tabs,
  pushToast,
} from '@/components/ui'
import { useTranslation } from '@/i18n/i18n'
import { useClientConfig, useUserSettings } from '@/session'
import { SettingsRow, SettingsSection, showErrorToast, showSuccessToast } from '../components/settings-section'

const tagStyleValues: ZTagStyle[] = [
  'as-generated',
  'lowercase-hyphens',
  'lowercase-spaces',
  'lowercase-underscores',
  'titlecase-spaces',
  'titlecase-hyphens',
  'camelCase',
]

type PromptScope = ZPrompt['appliesTo']
const promptScopeValues: PromptScope[] = ['all_tagging', 'text', 'images', 'summary']

/**
 * AI tagging/summarization preferences, curated tags, custom prompts, and live prompt preview
 */
export function AiTab(): JSX.Element {
  const { t } = useTranslation()
  const { config } = useClientConfig()
  const { settings, updateSettings } = useUserSettings()

  const promptsQuery = createQuery({
    key: ['prompts'] as const,
    fetcher: async () => promptsApi.list(),
  })

  const tagsQuery = createQuery({
    key: ['tags', 'ai-selector'] as const,
    fetcher: async () => tagsApi.list({ limit: 500 }),
  })

  const [newPromptText, setNewPromptText] = createSignal('')
  const [newPromptScope, setNewPromptScope] = createSignal<PromptScope>('all_tagging')
  const [tagToAddId, setTagToAddId] = createSignal('')

  const createPromptMutation = createMutation({
    mutationFn: async (body: Omit<ZPrompt, 'id'>) => promptsApi.create(body),
    invalidateKeys: [['prompts']],
    onSuccess: () => {
      setNewPromptText('')
      showSuccessToast(t('settings.ai.prompt_created'))
    },
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const updatePromptMutation = createMutation({
    mutationFn: async (input: { id: string; enabled: boolean }) =>
      promptsApi.update(input.id, { enabled: input.enabled }),
    invalidateKeys: [['prompts']],
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const deletePromptMutation = createMutation({
    mutationFn: async (promptId: string) => promptsApi.remove(promptId),
    invalidateKeys: [['prompts']],
    onSuccess: () => showSuccessToast(t('settings.ai.prompt_deleted')),
    onError: error => showErrorToast(t('settings.save_failed'), error),
  })

  const allTags = () => tagsQuery.data()?.tags ?? []
  const curatedIds = () => settings().curatedTagIds ?? []
  const curatedTags = createMemo(() => {
    const idSet = new Set(curatedIds())
    return allTags().filter(tag => idSet.has(tag.id))
  })
  const availableCuratedCandidates = createMemo(() => {
    const idSet = new Set(curatedIds())
    return allTags().filter(tag => !idSet.has(tag.id))
  })

  const autoTaggingChecked = () => settings().autoTaggingEnabled ?? config().inference.enableAutoTagging
  const autoSummarizationChecked = () =>
    settings().autoSummarizationEnabled ?? config().inference.enableAutoSummarization
  const effectiveLang = () => settings().inferredTagLang ?? config().inference.inferredTagLang ?? 'english'

  const languageOptions = createMemo(() =>
    Object.entries(langNameMappings).map(([key, label]) => ({
      value: key,
      label,
    })),
  )

  const tagStyleLabel = (style: ZTagStyle): string =>
    style === 'as-generated' ? t('settings.ai.no_preference') : t(`settings.ai.${style.replaceAll('-', '_')}`)

  const scopeLabelMap: Record<PromptScope, () => string> = {
    all_tagging: () => t('settings.ai.all_tagging'),
    text: () => t('settings.ai.text_tagging'),
    images: () => t('settings.ai.image_tagging'),
    summary: () => t('settings.ai.summarization'),
  }
  const scopeLabel = (scope: PromptScope): string => scopeLabelMap[scope]()

  async function saveCuratedTagIds(nextIds: string[]): Promise<void> {
    try {
      await updateSettings({ curatedTagIds: nextIds.length > 0 ? nextIds : null })
      pushToast({ title: t('settings.ai.curated_tags_updated'), variant: 'success' })
    } catch (error) {
      showErrorToast(t('settings.ai.curated_tags_update_failed'), error)
    }
  }

  function handleAddPrompt(event: SubmitEvent): void {
    event.preventDefault()
    const text = newPromptText().trim()
    if (text.length === 0) {
      pushToast({ title: t('settings.ai.prompt_required'), variant: 'error' })
      return
    }
    createPromptMutation.mutate({
      text,
      appliesTo: newPromptScope(),
      enabled: true,
    })
  }

  const activePrompts = createMemo(() => (promptsQuery.data()?.prompts ?? []).filter(p => p.enabled))
  const textPromptPreview = createMemo(() =>
    buildTextPromptUntruncated(
      effectiveLang(),
      activePrompts()
        .filter(p => p.appliesTo === 'all_tagging' || p.appliesTo === 'text')
        .map(p => p.text),
      'Bookmark URL: https://example.com\nContent: Example article body...',
      settings().tagStyle,
      curatedTags().map(tItem => tItem.name),
    ),
  )
  const imagePromptPreview = createMemo(() =>
    buildImagePrompt(
      effectiveLang(),
      activePrompts()
        .filter(p => p.appliesTo === 'all_tagging' || p.appliesTo === 'images')
        .map(p => p.text),
      settings().tagStyle,
      curatedTags().map(tItem => tItem.name),
    ),
  )
  const summaryPromptPreview = createMemo(() =>
    buildSummaryPromptUntruncated(
      effectiveLang(),
      activePrompts()
        .filter(p => p.appliesTo === 'summary')
        .map(p => p.text),
      'Example article body...',
    ),
  )

  return (
    <div class="space-y-6">
      <Show when={!config().inference.isConfigured}>
        <Alert variant="warning">
          AI inference is not configured on this server. Preferences saved here will apply once inference is enabled.
        </Alert>
      </Show>

      <SettingsSection title={t('settings.ai.preferences_title')} description={t('settings.ai.page_description')}>
        <SettingsRow label={t('settings.ai.auto_tagging')} description={t('settings.ai.auto_tagging_description')}>
          <Switch
            aria-label={t('settings.ai.auto_tagging')}
            checked={autoTaggingChecked()}
            onChange={checked => void updateSettings({ autoTaggingEnabled: checked })}
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.ai.auto_summarization')}
          description={t('settings.ai.auto_summarization_description')}
        >
          <Switch
            aria-label={t('settings.ai.auto_summarization')}
            checked={autoSummarizationChecked()}
            onChange={checked => void updateSettings({ autoSummarizationEnabled: checked })}
          />
        </SettingsRow>

        <SettingsRow label={t('settings.ai.tag_style')} description={t('settings.ai.tag_style_description')}>
          <Select
            aria-label={t('settings.ai.tag_style')}
            value={settings().tagStyle}
            options={tagStyleValues.map(style => ({ value: style, label: tagStyleLabel(style) }))}
            onChange={event => void updateSettings({ tagStyle: event.currentTarget.value as ZTagStyle })}
            class="min-w-48"
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.ai.inference_language')}
          description={t('settings.ai.inference_language_description')}
        >
          <Select
            aria-label={t('settings.ai.inference_language')}
            value={effectiveLang()}
            options={languageOptions()}
            onChange={event => void updateSettings({ inferredTagLang: event.currentTarget.value })}
            class="min-w-48"
          />
        </SettingsRow>

        <SettingsRow label={t('settings.ai.curated_tags')} description={t('settings.ai.curated_tags_description')}>
          <div class="flex max-w-sm flex-col gap-2">
            <div class="flex items-center gap-2">
              <Select
                aria-label={t('settings.ai.curated_tags')}
                value={tagToAddId()}
                placeholder={t('settings.ai.curated_tags_placeholder')}
                options={availableCuratedCandidates().map(tag => ({ value: tag.id, label: tag.name }))}
                onChange={event => setTagToAddId(event.currentTarget.value)}
                class="min-w-44"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={tagToAddId().length === 0}
                onClick={() => {
                  const id = tagToAddId()
                  if (id.length > 0) {
                    setTagToAddId('')
                    void saveCuratedTagIds([...curatedIds(), id])
                  }
                }}
              >
                {t('actions.add')}
              </Button>
            </div>
            <Show when={curatedTags().length > 0}>
              <div class="flex flex-wrap gap-1.5">
                <For each={curatedTags()}>
                  {tag => (
                    <Badge variant="secondary" class="gap-1.5">
                      <span>{tag.name}</span>
                      <button
                        type="button"
                        aria-label={`${t('actions.remove')} ${tag.name}`}
                        onClick={() => void saveCuratedTagIds(curatedIds().filter(id => id !== tag.id))}
                        class="rounded-full text-text-muted hover:text-text"
                      >
                        ×
                      </button>
                    </Badge>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title={t('settings.ai.tagging_rules')} description={t('settings.ai.tagging_rule_description')}>
        <form onSubmit={handleAddPrompt} class="flex flex-col gap-3 sm:flex-row sm:items-end">
          <Input
            label={t('settings.ai.add_custom_prompt')}
            placeholder="e.g. Always tag tutorials with the programming language"
            value={newPromptText()}
            onInput={event => setNewPromptText(event.currentTarget.value)}
            containerClass="flex-1"
          />
          <Select
            label={t('settings.ai.applies_to')}
            value={newPromptScope()}
            options={promptScopeValues.map(scope => ({ value: scope, label: scopeLabel(scope) }))}
            onChange={event => setNewPromptScope(event.currentTarget.value as PromptScope)}
            containerClass="sm:w-44"
          />
          <Button type="submit" loading={createPromptMutation.isPending()}>
            <Plus class="h-4 w-4" aria-hidden="true" />
            {t('actions.add')}
          </Button>
        </form>

        <Show when={!promptsQuery.isLoading()} fallback={<Skeleton class="h-24 rounded-[var(--radius-md)]" />}>
          <Show
            when={(promptsQuery.data()?.prompts.length ?? 0) > 0}
            fallback={
              <EmptyState
                icon={<Sparkles class="h-5 w-5" aria-hidden="true" />}
                title={t('settings.ai.no_custom_prompts')}
                description={t('settings.ai.no_custom_prompts_description')}
              />
            }
          >
            <ul class="divide-y divide-border rounded-[var(--radius-lg)] border border-border">
              <For each={promptsQuery.data()?.prompts ?? []}>
                {prompt => (
                  <li class="flex items-center justify-between gap-3 p-3.5">
                    <div class="min-w-0 flex-1 space-y-1">
                      <p class="text-sm text-text">{prompt.text}</p>
                      <Badge variant="outline">{scopeLabel(prompt.appliesTo)}</Badge>
                    </div>
                    <div class="flex shrink-0 items-center gap-3">
                      <Switch
                        aria-label={`Toggle prompt ${prompt.text}`}
                        checked={prompt.enabled}
                        onChange={enabled => updatePromptMutation.mutate({ id: prompt.id, enabled })}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={t('actions.delete')}
                        onClick={() => deletePromptMutation.mutate(prompt.id)}
                        class="text-danger hover:text-danger"
                      >
                        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Show>
      </SettingsSection>

      <SettingsSection
        title={t('settings.ai.prompt_preview')}
        description={t('settings.ai.prompt_preview_description')}
      >
        <Tabs defaultValue="text">
          <TabList>
            <TabTrigger value="text">{t('settings.ai.text_prompt')}</TabTrigger>
            <TabTrigger value="images">{t('settings.ai.images_prompt')}</TabTrigger>
            <TabTrigger value="summary">{t('settings.ai.summarization_prompt')}</TabTrigger>
          </TabList>
          <TabContent value="text">
            <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-border bg-bg p-3 text-xs text-text-muted">
              {textPromptPreview()}
            </pre>
          </TabContent>
          <TabContent value="images">
            <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-border bg-bg p-3 text-xs text-text-muted">
              {imagePromptPreview()}
            </pre>
          </TabContent>
          <TabContent value="summary">
            <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-border bg-bg p-3 text-xs text-text-muted">
              {summaryPromptPreview()}
            </pre>
          </TabContent>
        </Tabs>
      </SettingsSection>
    </div>
  )
}
