import path from 'node:path'
import serverConfig from '@liteuni/litekeep-shared/config'
import logger from '@liteuni/litekeep-shared/logger'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { db } from './drizzle'
import 'dotenv/config'

if (serverConfig.degradedMode) {
  logger.info('Skipping database migrations in degraded mode')
} else {
  migrate(db, {
    migrationsFolder: path.resolve(import.meta.dirname, './drizzle'),
  })
}
