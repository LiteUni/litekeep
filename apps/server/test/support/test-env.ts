import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

if (process.env.LITEKEEP_TEST_DATA_DIR === undefined) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'litekeep-server-test-'))
  fs.mkdirSync(path.join(tempDir, 'assets'), { recursive: true })
  process.env.LITEKEEP_TEST_DATA_DIR = tempDir
  process.env.DATA_DIR = tempDir
  process.env.BETTER_AUTH_SECRET = 'test-secret-for-litekeep-server-tests-0123456789'
  process.env.PUBLIC_URL = 'http://localhost:3000'
  process.env.RATE_LIMITING_ENABLED = 'false'
  process.on('exit', () => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })
}
