import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultServerAddr, getConfigPath, loadConfigFile, resolveGlobalConfig, writeConfigFile } from './config.ts'

const tempDirs: string[] = []

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'litekeep-cli-config-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(async dir => fs.rm(dir, { recursive: true, force: true })))
})

describe('cli config', () => {
  it('resolves XDG_CONFIG_HOME and fallback ~/.config/litekeep/config.json', () => {
    expect(getConfigPath({ XDG_CONFIG_HOME: '/tmp/xdg' }, '/home/alice')).toBe('/tmp/xdg/litekeep/config.json')
    expect(getConfigPath({}, '/home/alice')).toBe('/home/alice/.config/litekeep/config.json')
  })

  it('writes and loads config files with 0600 permissions while preserving extra fields', async () => {
    const dir = await createTempDir()
    const configPath = path.join(dir, 'litekeep', 'config.json')

    await writeConfigFile(configPath, {
      apiKey: 'lk_secret',
      serverAddr: 'https://keep.example.com',
      customField: 'preserved',
    })

    const loaded = loadConfigFile(configPath)
    expect(loaded).toEqual({
      apiKey: 'lk_secret',
      serverAddr: 'https://keep.example.com',
      customField: 'preserved',
    })
    const stat = await fs.stat(configPath)
    expect(stat.mode & 0o777).toBe(0o600)
  })

  it('resolves options in CLI -> env -> config -> default order', async () => {
    const dir = await createTempDir()
    const configPath = path.join(dir, 'config.json')
    await writeConfigFile(configPath, {
      apiKey: 'file-key',
      serverAddr: 'https://file.example.com/',
    })

    expect(resolveGlobalConfig({}, {}, configPath)).toEqual({
      apiKey: 'file-key',
      serverAddr: 'https://file.example.com',
      json: false,
    })

    expect(
      resolveGlobalConfig(
        {},
        { LITEKEEP_API_KEY: 'env-key', LITEKEEP_SERVER_ADDR: 'https://env.example.com/' },
        configPath,
      ),
    ).toEqual({
      apiKey: 'env-key',
      serverAddr: 'https://env.example.com',
      json: false,
    })

    expect(
      resolveGlobalConfig(
        { apiKey: 'cli-key', serverAddr: 'https://cli.example.com///', json: true },
        { LITEKEEP_API_KEY: 'env-key', LITEKEEP_SERVER_ADDR: 'https://env.example.com' },
        configPath,
      ),
    ).toEqual({
      apiKey: 'cli-key',
      serverAddr: 'https://cli.example.com',
      json: true,
    })
  })

  it('falls back to defaultServerAddr and throws when apiKey is missing', async () => {
    const dir = await createTempDir()
    const missingPath = path.join(dir, 'missing.json')

    expect(resolveGlobalConfig({ apiKey: 'only-key' }, {}, missingPath)).toEqual({
      apiKey: 'only-key',
      serverAddr: defaultServerAddr,
      json: false,
    })

    expect(() => resolveGlobalConfig({}, {}, missingPath)).toThrow(/Missing required option: --api-key/)
  })
})
