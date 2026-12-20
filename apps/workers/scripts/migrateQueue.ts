import process from 'node:process'
import { loadAllPlugins, prepareQueue } from '@liteuni/litekeep-core'
// Must load before @liteuni/litekeep-shared/config, which parses process.env at import time.
import 'dotenv/config'

/**
 * Runs the queue provider's migrations (e.g. liteque's queue.db) without
 * starting the workers. The workers also do this on startup.
 */
async function main() {
  await loadAllPlugins()
  await prepareQueue()
  // Plugins may leave connections open; exit explicitly.
  process.exit(0)
}

void main()
