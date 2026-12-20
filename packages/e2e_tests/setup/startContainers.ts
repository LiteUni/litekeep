import type { TestProject } from 'vitest/node'
import { execSync } from 'node:child_process'
import * as net from 'node:net'
import * as path from 'node:path'
import * as process from 'node:process'
import { fileURLToPath } from 'node:url'
import { waitUntil } from '../utils/general.ts'

async function getRandomPort(): Promise<number> {
  const server = net.createServer()
  return new Promise<number>((resolve, reject) => {
    server.unref()
    server.on('error', reject)
    server.listen(0, () => {
      const port = (server.address() as net.AddressInfo).port
      server.close(() => resolve(port))
    })
  })
}

async function waitForHealthy(port: number, timeout = 60000): Promise<void> {
  return waitUntil(
    async () => {
      const response = await fetch(`http://localhost:${port}/api/health`)
      return response.status === 200
    },
    'Containers are healthy',
    timeout,
  )
}

async function waitForAimockHealthy(port: number, timeout = 60000): Promise<void> {
  return waitUntil(
    async () => {
      const response = await fetch(`http://localhost:${port}/health`)
      return response.status === 200
    },
    'Aimock is healthy',
    timeout,
  )
}

export default async function ({ provide }: TestProject) {
  const currentDir = path.dirname(fileURLToPath(import.meta.url))
  const litekeepPort = await getRandomPort()
  const litekeepRemotePort = await getRandomPort()
  const aimockPort = await getRandomPort()
  const meiliPort = await getRandomPort()

  const buildArg =
    process.env.E2E_TEST_NO_BUILD !== undefined && process.env.E2E_TEST_NO_BUILD.length > 0 ? '' : '--build'

  console.warn(
    `Starting docker compose on ports litekeep=${litekeepPort} litekeep-remote=${litekeepRemotePort} aimock=${aimockPort} meili=${meiliPort}...`,
  )
  execSync(`docker compose up ${buildArg} -d --wait --wait-timeout 60`, {
    cwd: currentDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      LITEKEEP_PORT: litekeepPort.toString(),
      LITEKEEP_REMOTE_PORT: litekeepRemotePort.toString(),
      AIMOCK_PORT: aimockPort.toString(),
      MEILI_PORT: meiliPort.toString(),
    },
  })

  console.warn('Waiting for services to become healthy...')
  await Promise.all([
    waitForHealthy(litekeepPort),
    waitForHealthy(litekeepRemotePort),
    waitForAimockHealthy(aimockPort),
  ])

  await new Promise(resolve => setTimeout(resolve, 5000))

  provide('litekeepPort', litekeepPort)
  provide('litekeepRemotePort', litekeepRemotePort)
  provide('aimockPort', aimockPort)
  provide('meiliPort', meiliPort)

  process.env.LITEKEEP_PORT = litekeepPort.toString()
  process.env.AIMOCK_PORT = aimockPort.toString()
  process.env.MEILI_PORT = meiliPort.toString()

  return async () => {
    console.warn('Capturing docker logs...')
    try {
      const logsDir = path.join(currentDir, 'docker-logs')
      execSync(`mkdir -p "${logsDir}"`, { cwd: currentDir })

      const services = ['web', 'web-remote', 'sandbox', 'meilisearch', 'chrome', 'nginx', 'garage', 'aimock']
      for (const service of services) {
        try {
          execSync(`/bin/sh -c 'docker compose logs ${service} > "${logsDir}/${service}.log" 2>&1'`, {
            cwd: currentDir,
          })
          console.warn(`Captured logs for ${service}`)
        } catch (error) {
          console.error(`Failed to capture logs for ${service}:`, error)
        }
      }
    } catch (error) {
      console.error('Failed to capture docker logs:', error)
    }

    console.warn('Stopping docker compose...')
    execSync('docker compose down', {
      cwd: currentDir,
      stdio: 'inherit',
    })
  }
}

declare module 'vitest' {
  export interface ProvidedContext {
    litekeepPort: number
    litekeepRemotePort: number
    aimockPort: number
    meiliPort: number
  }
}
