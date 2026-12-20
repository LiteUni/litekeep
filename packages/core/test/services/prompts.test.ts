import type { CustomTestContext } from '../test-utils'
import type { zNewPromptSchema } from '@liteuni/litekeep-shared/schemas/prompts'
import type { z } from 'zod'
import { beforeEach, describe, expect, it } from 'vitest'
import { promptsService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

beforeEach<CustomTestContext>(defaultBeforeEach(true))

describe('prompts Service', () => {
  it<CustomTestContext>('create prompt', async ({ ctxFor }) => {
    const ctx = ctxFor(0)
    const newPromptInput: z.infer<typeof zNewPromptSchema> = {
      text: 'Test prompt text',
      appliesTo: 'summary',
    }

    const createdPrompt = await promptsService.create(ctx, { ...newPromptInput })

    expect(createdPrompt).toMatchObject({
      text: newPromptInput.text,
      appliesTo: newPromptInput.appliesTo,
      enabled: true,
    })

    const prompts = await promptsService.list(ctx)
    const promptFromList = prompts.find(p => p.id === createdPrompt.id)
    expect(promptFromList).toBeDefined()
    expect(promptFromList?.text).toEqual(newPromptInput.text)
  })

  it<CustomTestContext>('update prompt', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdPrompt = await promptsService.create(ctx, {
      text: 'Original text',
      appliesTo: 'summary',
    })

    const updatedPrompt = await promptsService.update(ctx, {
      promptId: createdPrompt.id,
      text: 'Updated text',
      appliesTo: 'summary',
      enabled: false,
    })

    expect(updatedPrompt.text).toEqual('Updated text')
    expect(updatedPrompt.appliesTo).toEqual('summary')
    expect(updatedPrompt.enabled).toEqual(false)

    const prompts = await promptsService.list(ctx)
    const promptFromList = prompts.find(p => p.id === createdPrompt.id)
    expect(promptFromList).toBeDefined()
    expect(promptFromList?.text).toEqual('Updated text')
    expect(promptFromList?.enabled).toEqual(false)

    await expect(async () =>
      promptsService.update(ctx, {
        promptId: 'non-existent-id',
        text: 'Should fail',
        appliesTo: 'summary',
        enabled: true,
      }),
    ).rejects.toThrow(/Prompt not found/)
  })

  it<CustomTestContext>('list prompts', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const emptyPrompts = await promptsService.list(ctx)
    expect(emptyPrompts).toEqual([])

    await promptsService.create(ctx, {
      text: 'Prompt 1',
      appliesTo: 'summary',
    })
    await promptsService.create(ctx, {
      text: 'Prompt 2',
      appliesTo: 'summary',
    })

    const prompts = await promptsService.list(ctx)
    expect(prompts.length).toEqual(2)
    expect(prompts.some(p => p.text === 'Prompt 1')).toBeTruthy()
    expect(prompts.some(p => p.text === 'Prompt 2')).toBeTruthy()
  })

  it<CustomTestContext>('delete prompt', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdPrompt = await promptsService.create(ctx, {
      text: 'To be deleted',
      appliesTo: 'summary',
    })

    await promptsService.delete(ctx, { promptId: createdPrompt.id })

    const prompts = await promptsService.list(ctx)
    expect(prompts.some(p => p.id === createdPrompt.id)).toBeFalsy()
  })

  it<CustomTestContext>('privacy for prompts', async ({ ctxFor }) => {
    const ctx0 = ctxFor(0)
    const ctx1 = ctxFor(1)

    const user1Prompt = await promptsService.create(ctx0, {
      text: 'User 1 prompt',
      appliesTo: 'summary',
    })
    const user2Prompt = await promptsService.create(ctx1, {
      text: 'User 2 prompt',
      appliesTo: 'summary',
    })

    await expect(async () => promptsService.delete(ctx0, { promptId: user2Prompt.id })).rejects.toThrow(
      /User is not allowed to access resource/,
    )

    const user1Prompts = await promptsService.list(ctx0)
    expect(user1Prompts.length).toEqual(1)
    expect(user1Prompts[0].id).toEqual(user1Prompt.id)

    const user2Prompts = await promptsService.list(ctx1)
    expect(user2Prompts.length).toEqual(1)
    expect(user2Prompts[0].id).toEqual(user2Prompt.id)
  })
})
