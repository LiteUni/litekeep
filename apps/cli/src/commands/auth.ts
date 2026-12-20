import type { CliConfigFile } from '../config/config.ts'
import type { CliRuntimeDeps } from './context.ts'
import { command } from 'clerc'
import {
  defaultServerAddr,
  getConfigPath,
  loadConfigFile,
  normalizeServerAddr,
  writeConfigFile,
} from '../config/config.ts'
import { printObject, printStatusMessage } from '../display/output.ts'
import { confirmPrompt, extractGlobalOptions, failWithError, pathExists, promptInputValue } from './context.ts'

function readExistingConfig(configPath: string, force: boolean): CliConfigFile {
  try {
    return loadConfigFile(configPath)
  } catch (error) {
    if (force) {
      return {}
    }
    throw error
  }
}

export function createAuthCommand(deps: CliRuntimeDeps = {}) {
  const initCmd = command('init', {
    description: 'Setup CLI authentication config',
    flags: {
      force: {
        short: 'f',
        type: Boolean,
        default: false,
        description: 'Overwrite an existing config without confirmation',
      },
    },
    run: async ctx => {
      const globals = extractGlobalOptions(ctx.flags)
      const configPath = deps.configPath ?? getConfigPath(ctx.terminal.env)
      const force = ctx.flags.force

      try {
        const existingConfig = readExistingConfig(configPath, force)

        if ((await pathExists(configPath)) && !force) {
          if (!ctx.terminal.isInputTTY && deps.confirm === undefined) {
            throw new Error(`Config file already exists at ${configPath}. Re-run with --force to overwrite it.`)
          }
          const confirmed = await confirmPrompt(
            `Config file already exists at ${configPath}. Update it? (yes/no): `,
            ctx.terminal,
            deps,
            'Auth init aborted by user',
          )
          if (!confirmed) {
            return
          }
        }

        const serverAddrInput =
          globals.serverAddr ??
          (await promptInputValue(
            'LiteKeep server address',
            existingConfig.serverAddr ?? defaultServerAddr,
            ctx.terminal,
            deps,
          ))
        const apiKeyInput =
          globals.apiKey ?? (await promptInputValue('LiteKeep API key', existingConfig.apiKey, ctx.terminal, deps))

        if (
          serverAddrInput === undefined ||
          serverAddrInput.length === 0 ||
          apiKeyInput === undefined ||
          apiKeyInput.length === 0
        ) {
          throw new Error('Both server address and API key are required')
        }

        const normalizedServer = normalizeServerAddr(serverAddrInput)
        await writeConfigFile(configPath, {
          ...existingConfig,
          serverAddr: normalizedServer,
          apiKey: apiKeyInput,
        })

        if (globals.json) {
          printObject(ctx.terminal, { configPath, serverAddr: normalizedServer }, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Wrote auth config to ${configPath}`)
        }
      } catch (error) {
        failWithError(ctx, 'Failed to initialize auth config', error)
      }
    },
  })

  return command('auth', {
    description: 'Authentication commands',
    commands: [initCmd],
  })
}
