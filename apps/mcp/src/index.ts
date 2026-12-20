import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { createMcpServer } from './shared.ts'
import './tools/index.ts'

serveStdio(createMcpServer)
