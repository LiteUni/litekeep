import type { CliConnection, CreateConnectionOptions } from '../client/client.ts'
import type { CliTerminal } from '../display/output.ts'
import * as fs from 'node:fs/promises'
import * as process from 'node:process'
import * as readline from 'node:readline/promises'
import { createConnection } from '../client/client.ts'
import { resolveGlobalConfig } from '../config/config.ts'
import { printErrorMessageWithReason, printStatusMessage } from '../display/output.ts'

export interface CommandTerminal extends CliTerminal {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly isInputTTY: boolean
  readonly readStdin: () => Promise<string>
}

export interface CommandContextLike {
  readonly flags: Record<string, unknown>
  readonly terminal: CommandTerminal
  readonly exit: (code?: number) => never
}

export interface CliRuntimeDeps {
  readonly fetch?: typeof globalThis.fetch
  readonly createConnection?: (opts: CreateConnectionOptions) => CliConnection
  readonly configPath?: string
  readonly confirm?: (question: string, terminal: CommandTerminal) => Promise<boolean>
  readonly promptInput?: (prompt: string, existing?: string, terminal?: CommandTerminal) => Promise<string | undefined>
  readonly version?: string
}

export function extractGlobalOptions(flags: Record<string, unknown>): {
  serverAddr?: string
  apiKey?: string
  json: boolean
} {
  return {
    serverAddr: typeof flags.serverAddr === 'string' && flags.serverAddr.length > 0 ? flags.serverAddr : undefined,
    apiKey: typeof flags.apiKey === 'string' && flags.apiKey.length > 0 ? flags.apiKey : undefined,
    json: flags.json === true,
  }
}

export function resolveRuntimeConnection(
  ctx: CommandContextLike,
  deps: CliRuntimeDeps,
): { conn: CliConnection; json: boolean } {
  const raw = extractGlobalOptions(ctx.flags)
  const resolved = resolveGlobalConfig(raw, ctx.terminal.env, deps.configPath)
  const connect = deps.createConnection ?? createConnection
  return {
    conn: connect({
      serverAddr: resolved.serverAddr,
      apiKey: resolved.apiKey,
      fetch: deps.fetch,
    }),
    json: resolved.json,
  }
}

export function failWithError(
  ctx: Pick<CommandContextLike, 'terminal' | 'exit'>,
  message: string,
  error: unknown,
): never {
  printErrorMessageWithReason(ctx.terminal, message, error)
  return ctx.exit(1)
}

export async function confirmPrompt(
  question: string,
  terminal: CommandTerminal,
  deps: CliRuntimeDeps,
  abortMessage: string,
): Promise<boolean> {
  if (deps.confirm !== undefined) {
    const accepted = await deps.confirm(question, terminal)
    if (!accepted) {
      printStatusMessage(terminal, false, abortMessage)
    }
    return accepted
  }

  if (!terminal.isInputTTY) {
    throw new Error('Confirmation required in non-interactive mode; re-run with --yes')
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  try {
    const answer = (await rl.question(question)).trim().toLowerCase()
    const accepted = answer === 'y' || answer === 'yes'
    if (!accepted) {
      printStatusMessage(terminal, false, abortMessage)
    }
    return accepted
  } finally {
    rl.close()
  }
}

export async function promptInputValue(
  prompt: string,
  existing: string | undefined,
  terminal: CommandTerminal,
  deps: CliRuntimeDeps,
): Promise<string | undefined> {
  if (deps.promptInput !== undefined) {
    return deps.promptInput(prompt, existing, terminal)
  }
  if (!terminal.isInputTTY) {
    return existing
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr })
  try {
    const suffix = existing !== undefined && existing.length > 0 ? ` [${existing}]` : ''
    const answer = (await rl.question(`${prompt}${suffix}: `)).trim()
    return answer.length > 0 ? answer : existing
  } finally {
    rl.close()
  }
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}
