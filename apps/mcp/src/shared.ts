import type { Icon, StandardSchemaWithJSON, ToolAnnotations, ToolCallback } from '@modelcontextprotocol/server'
import * as process from 'node:process'
import { createLitekeepClient } from '@liteuni/litekeep-sdk'
import { McpServer } from '@modelcontextprotocol/server'
import TurndownService from 'turndown'

declare const __litekeepMcpVersion__: string | undefined

export const mcpVersion = typeof __litekeepMcpVersion__ !== 'undefined' ? __litekeepMcpVersion__ : '0.36.0'

const addr = (process.env.LITEKEEP_API_ADDR ?? '').replace(/\/+$/, '')
const apiKey = process.env.LITEKEEP_API_KEY ?? ''

function getCustomHeaders(): Record<string, string> {
  const raw = process.env.LITEKEEP_CUSTOM_HEADERS
  if (raw === undefined || raw.length === 0) {
    return {}
  }
  try {
    return JSON.parse(raw) as Record<string, string>
  } catch (error) {
    console.error('Failed to parse LITEKEEP_CUSTOM_HEADERS', error)
    return {}
  }
}

export const litekeepClient = createLitekeepClient({
  baseUrl: `${addr}/api/v1`,
  headers: {
    ...getCustomHeaders(),
    'Content-Type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  },
})

type ToolRegistration = (server: McpServer) => void

const toolRegistrations: ToolRegistration[] = []

export function registerTool<
  OutputArgs extends StandardSchemaWithJSON,
  InputArgs extends StandardSchemaWithJSON | undefined = undefined,
>(
  name: string,
  config: {
    title?: string
    description?: string
    inputSchema?: InputArgs
    outputSchema?: OutputArgs
    annotations?: ToolAnnotations
    icons?: Icon[]
    _meta?: Record<string, unknown>
  },
  callback: ToolCallback<InputArgs>,
): void {
  toolRegistrations.push(server => {
    server.registerTool(name, config, callback)
  })
}

export function createMcpServer() {
  const server = new McpServer({
    name: 'LiteKeep',
    version: mcpVersion,
  })

  for (const register of toolRegistrations) {
    register(server)
  }

  return server
}

export const turndownService = new TurndownService()
