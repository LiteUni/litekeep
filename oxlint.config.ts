import oxlint from '@mzwing/oxc-config'

export default oxlint({
  type: 'app',
  solid: true,
  typescript: true,
  antislop: true,
  ignores: [
    '**/dist/**',
    'coverage/**',
    'data/**',
    'snapshots/**',
    'packages/db/drizzle/**',
    'packages/open-api/litekeep-openapi-spec.json',
    'packages/sdk/src/litekeep-api.d.ts',
    'packages/e2e_tests/setup/html/**',
    '.agents/**',
  ],
})
