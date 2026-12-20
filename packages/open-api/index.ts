import * as fs from 'node:fs'
import * as process from 'node:process'

const specPath = './litekeep-openapi-spec.json'

async function renderOpenApiSpec(): Promise<string> {
  // Prevent @liteuni/litekeep-db/drizzle from opening a stray ./db.db when loading server routes
  ;(globalThis as { __litekeepSqlite?: unknown }).__litekeepSqlite ??= {}
  const { getOpenApiDocument } = await import('@liteuni/litekeep-server')
  return JSON.stringify(getOpenApiDocument(), null, 2)
}

async function main(): Promise<void> {
  const nextContent = await renderOpenApiSpec()
  if (process.argv[2] === 'check') {
    const currentContent = fs.readFileSync(specPath, { encoding: 'utf-8' })
    if (currentContent !== nextContent) {
      process.exit(1)
    }
    return
  }

  fs.writeFileSync(specPath, nextContent, { encoding: 'utf-8' })
}

void main()
