import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// Release snapshots are named seed-data-v<version>.tar.gz, local builds seed-data-<timestamp>.tar.gz
const SNAPSHOT_PATTERN = /^seed-data-(?:v\d+\.\d+\.\d+|\d{4}-\d{2}-\d{2}-\d{6})\.tar\.gz$/

function out(line: string): void {
  process.stdout.write(`${line}\n`)
}

function logStep(title: string): void {
  out(`\n== ${title}`)
}

function logInfo(message: string): void {
  out(`  -- ${message}`)
}

function logSuccess(message: string): void {
  out(`  OK ${message}`)
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.stat(targetPath)
    return true
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

function parseArgs(): { force: boolean; snapshot: string | null } {
  const args = process.argv.slice(2)
  let snapshot: string | null = null
  let force = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--force') {
      force = true
    } else if (arg === '--snapshot' || arg.startsWith('--snapshot=')) {
      snapshot = arg === '--snapshot' ? (args[++i] ?? '') : arg.slice('--snapshot='.length)
      if (snapshot === '' || snapshot.startsWith('--')) {
        throw new Error('--snapshot expects a snapshot archive name')
      }
    } else if (arg !== '--') {
      // Rejected so a typo can't fall back to the default snapshot and overwrite data with --force
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return { force, snapshot }
}

interface SnapshotInfo {
  archivePath: string
  version: number[]
  createdAt: string
}

async function readSnapshotInfo(snapshotsDir: string, archive: string): Promise<SnapshotInfo> {
  const manifestPath = path.join(snapshotsDir, archive.replace(/\.tar\.gz$/, '.json'))
  let rawVersion = 'dev'
  let createdAt = ''
  if (await pathExists(manifestPath)) {
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as {
      litekeepVersion?: string
      createdAt?: string
    }
    rawVersion = manifest.litekeepVersion ?? 'dev'
    createdAt = manifest.createdAt ?? ''
  }
  const version = rawVersion === 'dev' ? [Infinity, Infinity, Infinity] : rawVersion.split('.').map(Number)
  return { archivePath: path.join(snapshotsDir, archive), version, createdAt }
}

function compareSnapshots(a: SnapshotInfo, b: SnapshotInfo): number {
  for (let i = 0; i < 3; i++) {
    if (a.version[i] !== b.version[i]) {
      return a.version[i] < b.version[i] ? -1 : 1
    }
  }
  return a.createdAt.localeCompare(b.createdAt)
}

async function findLatestSnapshot(snapshotsDir: string): Promise<string> {
  const entries = await fs.readdir(snapshotsDir)
  const snapshots = await Promise.all(
    entries.filter(entry => SNAPSHOT_PATTERN.test(entry)).map(async entry => readSnapshotInfo(snapshotsDir, entry)),
  )

  const latest = snapshots.sort(compareSnapshots).at(-1)
  if (!latest) {
    throw new Error(`No seed snapshots found in ${snapshotsDir}`)
  }

  return latest.archivePath
}

async function main(): Promise<void> {
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const repoRoot = path.join(__dirname, '..', '..', '..')
  const snapshotsDir = path.join(repoRoot, 'snapshots')
  const dataDir = path.join(repoRoot, 'data')
  const { force, snapshot } = parseArgs()

  logStep('Finding seed snapshot')
  const snapshotPath =
    snapshot !== null && snapshot !== '' ? path.resolve(snapshotsDir, snapshot) : await findLatestSnapshot(snapshotsDir)
  logInfo(`Using ${path.relative(repoRoot, snapshotPath)}`)

  if ((await pathExists(dataDir)) && !force) {
    throw new Error(`Refusing to overwrite existing data dir at ${dataDir}. Re-run with --force to replace it.`)
  }

  // Extract next to the data dir first so a failed archive leaves existing data untouched
  logStep('Extracting seed snapshot')
  const stagingDir = `${dataDir}.staging-${process.pid}`
  await fs.rm(stagingDir, { force: true, recursive: true })
  await fs.mkdir(stagingDir, { recursive: true })
  try {
    execFileSync('tar', ['-xzf', snapshotPath, '-C', stagingDir], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
  } catch (error) {
    await fs.rm(stagingDir, { force: true, recursive: true })
    throw error
  }

  if (await pathExists(dataDir)) {
    logStep('Replacing existing data dir')
    await fs.rm(dataDir, { force: true, recursive: true })
  }
  await fs.rename(stagingDir, dataDir)

  logSuccess(`Applied snapshot to ${dataDir}`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
