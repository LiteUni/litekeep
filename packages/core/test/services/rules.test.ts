import type { CustomTestContext } from '../test-utils'
import type { RuleEngineRule } from '@liteuni/litekeep-shared/schemas/rules'
import { beforeEach, describe, expect, it } from 'vitest'
import { listsService, rulesService, tagsService } from '../../src/services/index'
import { defaultBeforeEach } from '../test-utils'

describe('rules Service', () => {
  let tagId1: string
  let tagId2: string
  let otherUserTagId: string

  let listId: string
  let otherUserListId: string

  beforeEach<CustomTestContext>(async ctx => {
    await defaultBeforeEach(true)(ctx)

    const ctx0 = ctx.ctxFor(0)
    const ctx1 = ctx.ctxFor(1)

    tagId1 = (await tagsService.create(ctx0, { name: 'Tag 1' })).id
    tagId2 = (await tagsService.create(ctx0, { name: 'Tag 2' })).id
    otherUserTagId = (await tagsService.create(ctx1, { name: 'Tag 1' })).id

    listId = (await listsService.create(ctx0, { name: 'List 1', icon: '😘' })).id
    otherUserListId = (await listsService.create(ctx1, { name: 'List 1', icon: '😘' })).id
  })

  it<CustomTestContext>('create rule with valid data', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const validRuleInput: Omit<RuleEngineRule, 'id'> = {
      name: 'Valid Rule',
      description: 'A test rule',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [
        { type: 'addTag', tagId: tagId1 },
        { type: 'addToList', listId },
      ],
    }

    const createdRule = await rulesService.create(ctx, validRuleInput)
    expect(createdRule).toMatchObject({
      name: 'Valid Rule',
      description: 'A test rule',
      enabled: true,
      event: validRuleInput.event,
      condition: validRuleInput.condition,
      actions: validRuleInput.actions,
    })
  })

  it<CustomTestContext>('create rule fails with invalid data (no actions)', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
      name: 'Invalid Rule',
      description: 'Missing actions',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [],
    }

    await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(
      /You must specify at least one action/,
    )
  })

  it<CustomTestContext>('create rule fails with invalid event (empty tagId)', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
      name: 'Invalid Rule',
      description: 'Invalid event',
      enabled: true,
      event: { type: 'tagAdded', tagId: '' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    }

    await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(
      /You must specify a tag for this event type/,
    )
  })

  it<CustomTestContext>('create rule fails with invalid condition (empty tagId in hasTag)', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
      name: 'Invalid Rule',
      description: 'Invalid condition',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'hasTag', tagId: '' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    }

    await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(
      /You must specify a tag for this condition type/,
    )
  })

  it<CustomTestContext>('update rule with valid data', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdRule = await rulesService.create(ctx, {
      name: 'Original Rule',
      description: 'Original desc',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    })

    const validUpdateInput: RuleEngineRule = {
      id: createdRule.id,
      name: 'Updated Rule',
      description: 'Updated desc',
      enabled: false,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'removeTag', tagId: tagId2 }],
    }

    const updatedRule = await rulesService.update(ctx, validUpdateInput)
    expect(updatedRule).toMatchObject({
      id: createdRule.id,
      name: 'Updated Rule',
      description: 'Updated desc',
      enabled: false,
      event: validUpdateInput.event,
      condition: validUpdateInput.condition,
      actions: validUpdateInput.actions,
    })
  })

  it<CustomTestContext>('update rule fails with invalid data (empty action tagId)', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdRule = await rulesService.create(ctx, {
      name: 'Original Rule',
      description: 'Original desc',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    })

    const invalidUpdateInput: RuleEngineRule = {
      id: createdRule.id,
      name: 'Updated Rule',
      description: 'Updated desc',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'removeTag', tagId: '' }],
    }

    await expect(async () => rulesService.update(ctx, invalidUpdateInput)).rejects.toThrow(
      /You must specify a tag for this action type/,
    )
  })

  it<CustomTestContext>('delete rule', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    const createdRule = await rulesService.create(ctx, {
      name: 'Rule to Delete',
      description: '',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    })

    await rulesService.delete(ctx, { id: createdRule.id })

    await expect(async () => rulesService.update(ctx, { ...createdRule, name: 'Updated' })).rejects.toThrow(
      /Rule not found/,
    )
  })

  it<CustomTestContext>('list rules', async ({ ctxFor }) => {
    const ctx = ctxFor(0)

    await rulesService.create(ctx, {
      name: 'Rule 1',
      description: '',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId1 }],
    })

    await rulesService.create(ctx, {
      name: 'Rule 2',
      description: '',
      enabled: true,
      event: { type: 'bookmarkAdded' },
      condition: { type: 'alwaysTrue' },
      actions: [{ type: 'addTag', tagId: tagId2 }],
    })

    const rulesList = await rulesService.list(ctx)
    expect(rulesList.rules.length).toBeGreaterThanOrEqual(2)
    expect(rulesList.rules.some(rule => rule.name === 'Rule 1')).toBeTruthy()
    expect(rulesList.rules.some(rule => rule.name === 'Rule 2')).toBeTruthy()
  })

  describe('privacy checks', () => {
    it<CustomTestContext>("cannot access or manipulate another user's rule", async ({ ctxFor }) => {
      const ctxUserA = ctxFor(0)
      const ctxUserB = ctxFor(1)

      const createdRule = await rulesService.create(ctxUserA, {
        name: "User A's Rule",
        description: 'A rule for User A',
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'addTag', tagId: tagId1 }],
      })

      const updateInput: RuleEngineRule = {
        id: createdRule.id,
        name: 'Trying to Update',
        description: 'Unauthorized update',
        enabled: true,
        event: createdRule.event,
        condition: createdRule.condition,
        actions: createdRule.actions,
      }

      await expect(async () => rulesService.update(ctxUserB, updateInput)).rejects.toThrow(/Rule not found/)
    })

    it<CustomTestContext>("cannot create rule with event on another user's tag", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
        name: 'Invalid Rule',
        description: "Event with other user's tag",
        enabled: true,
        event: { type: 'tagAdded', tagId: otherUserTagId },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'addTag', tagId: tagId1 }],
      }

      await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(/Tag not found/)
    })

    it<CustomTestContext>("cannot create rule with condition on another user's tag", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
        name: 'Invalid Rule',
        description: "Condition with other user's tag",
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'hasTag', tagId: otherUserTagId },
        actions: [{ type: 'addTag', tagId: tagId1 }],
      }

      await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(/Tag not found/)
    })

    it<CustomTestContext>("cannot create rule with action on another user's tag", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
        name: 'Invalid Rule',
        description: "Action with other user's tag",
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'addTag', tagId: otherUserTagId }],
      }

      await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(/Tag not found/)
    })

    it<CustomTestContext>("cannot create rule with event on another user's list", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
        name: 'Invalid Rule',
        description: "Event with other user's list",
        enabled: true,
        event: { type: 'addedToList', listIds: [otherUserListId] },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'addTag', tagId: tagId1 }],
      }

      await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(/List not found/)

      await expect(async () =>
        rulesService.create(ctx, {
          ...invalidRuleInput,
          event: { type: 'addedToList', listIds: [listId, otherUserListId] },
        }),
      ).rejects.toThrow(/List not found/)
    })

    it<CustomTestContext>("cannot create rule with action on another user's list", async ({ ctxFor }) => {
      const ctx = ctxFor(0)

      const invalidRuleInput: Omit<RuleEngineRule, 'id'> = {
        name: 'Invalid Rule',
        description: "Action with other user's list",
        enabled: true,
        event: { type: 'bookmarkAdded' },
        condition: { type: 'alwaysTrue' },
        actions: [{ type: 'addToList', listId: otherUserListId }],
      }

      await expect(async () => rulesService.create(ctx, invalidRuleInput)).rejects.toThrow(/List not found/)
    })
  })
})
