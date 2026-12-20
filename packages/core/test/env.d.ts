import type { D1Migration } from '@cloudflare/vitest-plugin'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'

declare module 'cloudflare:workers' {
  export const env: LitekeepEnv & {
    DB: D1Database
    ASSETS_BUCKET: R2Bucket
    QUEUE: Queue
    TEST_MIGRATIONS: D1Migration[]
  }
}

declare global {
  namespace Cloudflare {
    interface Env extends LitekeepEnv {
      DB: D1Database
      ASSETS_BUCKET: R2Bucket
      QUEUE: Queue
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}
