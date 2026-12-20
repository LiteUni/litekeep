import * as fs from 'node:fs'
import * as process from 'node:process'

const specPath = './litekeep-openapi-spec.json'

async function renderOpenApiSpec(): Promise<string> {
  const { getOpenApiDocument } = await import('@liteuni/litekeep-worker')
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
