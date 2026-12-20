import { oxfmt } from '@mzwing/oxc-config'

export default oxfmt({
  ignores: [
    '**/dist/**',
    'coverage/**',
    'data/**',
    'snapshots/**',
    'pnpm-lock.yaml',
    'packages/db/drizzle/**',
    'packages/open-api/litekeep-openapi-spec.json',
    'packages/sdk/src/litekeep-api.d.ts',
    'packages/e2e_tests/setup/html/**',
    '.agents/**',
  ],
})
