import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import * as process from 'node:process'
import { z } from 'zod'

export interface GlobalCliConfig {
  apiKey: string
  serverAddr: string
  json: boolean
}

export interface RawGlobalOptions {
  apiKey?: string
  serverAddr?: string
  json?: boolean
}

export const defaultServerAddr = 'http://localhost:3000'

const cliConfigFileSchema = z
  .object({
    apiKey: z.string().min(1).optional(),
    serverAddr: z.string().min(1).optional(),
  })
  .loose()

export type CliConfigFile = z.infer<typeof cliConfigFileSchema>

export function normalizeServerAddr(serverAddr: string): string {
  return serverAddr.replace(/\/+$/, '')
}

export function getConfigPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  homeDir = os.homedir(),
): string {
  const xdgConfigHome = env.XDG_CONFIG_HOME
  const configHome =
    xdgConfigHome !== undefined && xdgConfigHome.length > 0 ? xdgConfigHome : path.join(homeDir, '.config')
  return path.join(configHome, 'litekeep', 'config.json')
}

export function loadConfigFile(configPath = getConfigPath()): CliConfigFile {
  if (!fs.existsSync(configPath)) {
    return {}
  }

  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as unknown
  return cliConfigFileSchema.parse(parsed)
}

export async function writeConfigFile(configPath: string, data: CliConfigFile): Promise<void> {
  await fsp.mkdir(path.dirname(configPath), { recursive: true })
  await fsp.writeFile(configPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf-8',
    mode: 0o600,
  })
  await fsp.chmod(configPath, 0o600)
}

export function resolveGlobalConfig(
  opts: RawGlobalOptions,
  env: Readonly<Record<string, string | undefined>> = process.env,
  configPath = getConfigPath(env),
): GlobalCliConfig {
  const directApiKey = opts.apiKey ?? env.LITEKEEP_API_KEY
  const directServerAddr = opts.serverAddr ?? env.LITEKEEP_SERVER_ADDR

  if (
    directApiKey !== undefined &&
    directApiKey.length > 0 &&
    directServerAddr !== undefined &&
    directServerAddr.length > 0
  ) {
    return {
      apiKey: directApiKey,
      serverAddr: normalizeServerAddr(directServerAddr),
      json: Boolean(opts.json),
    }
  }

  const config = loadConfigFile(configPath)
  const apiKey = directApiKey ?? config.apiKey
  const serverAddr = directServerAddr ?? config.serverAddr ?? defaultServerAddr

  if (apiKey === undefined || apiKey.length === 0) {
    throw new Error(
      `Missing required option: --api-key. Provide it as a CLI option, LITEKEEP_API_KEY env var, or in ${configPath}.`,
    )
  }

  return {
    apiKey,
    serverAddr: normalizeServerAddr(serverAddr),
    json: Boolean(opts.json),
  }
}
