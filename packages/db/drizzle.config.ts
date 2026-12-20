import type { Config } from 'drizzle-kit'
import serverConfig from '@liteuni/litekeep-shared/config'
import 'dotenv/config'

const databaseURL = serverConfig.dataDir ? `${serverConfig.dataDir}/db.db` : './db.db'

export default {
  dialect: 'sqlite',
  schema: './schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: databaseURL,
  },
} satisfies Config
