import type { CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { litekeepClient, registerTool } from '../shared.ts'
import { toMcpToolError } from '../utils.ts'

const getAssetInputSchema = {
  assetId: z.string().min(1).describe('The ID of the asset to retrieve.'),
}

export async function getAssetHandler({ assetId }: { assetId: string }): Promise<CallToolResult> {
  const res = await litekeepClient.GET('/assets/{assetId}/signed-url', {
    params: {
      path: {
        assetId,
      },
    },
  })
  if (res.data === undefined) {
    return toMcpToolError(res.error)
  }

  return {
    content: [
      {
        type: 'text',
        text: `Asset ID: ${res.data.assetId}\nSigned URL: ${res.data.signedUrl}\nExpires at: ${res.data.expiresAt}`,
      },
    ],
  }
}

registerTool(
  'get-asset',
  {
    description: 'Get a temporary signed URL for downloading an asset by its asset ID.',
    inputSchema: z.object(getAssetInputSchema),
  },
  getAssetHandler,
)
