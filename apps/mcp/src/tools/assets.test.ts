import type { CallToolResult } from '@modelcontextprotocol/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAssetHandler } from './assets.ts'

const { mockClient, mockTool } = vi.hoisted(() => ({
  mockClient: {
    GET: vi.fn(),
  },
  mockTool: vi.fn(),
}))

vi.mock('../shared.ts', () => ({
  litekeepClient: mockClient,
  registerTool: mockTool,
}))

function textOf(result: CallToolResult): string {
  const first = result.content[0]
  if (first === undefined || first.type !== 'text') {
    throw new Error(`expected text content, got ${JSON.stringify(first)}`)
  }
  return first.text
}

beforeEach(() => {
  mockClient.GET.mockReset()
})

describe('get-asset', () => {
  it('returns a signed URL and its expiry', async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: {
        assetId: 'asset_1',
        signedUrl: 'https://example.com/api/public/assets/asset_1?token=signed-token',
        expiresAt: '2026-01-01T01:00:00.000Z',
      },
      error: undefined,
    })

    const result = await getAssetHandler({ assetId: 'asset_1' })

    expect(mockClient.GET).toHaveBeenCalledWith('/assets/{assetId}/signed-url', {
      params: { path: { assetId: 'asset_1' } },
    })
    expect(textOf(result)).toContain('asset_1')
    expect(textOf(result)).toContain('https://example.com/api/public/assets/asset_1?token=signed-token')
    expect(textOf(result)).toContain('2026-01-01T01:00:00.000Z')
  })

  it('returns an MCP error when the asset cannot be accessed', async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: undefined,
      error: {
        code: 'NOT_FOUND',
        message: 'Asset not found',
      },
    })

    const result = await getAssetHandler({ assetId: 'missing' })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('Asset not found')
  })
})
