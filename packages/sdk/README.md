# LiteKeep SDK

Official TypeScript SDK for the LiteKeep REST API (`/api/v1`).

## Installation

```sh
pnpm add @liteuni/litekeep-sdk
```

## Usage

```ts
import { createLitekeepClient } from '@liteuni/litekeep-sdk'

const client = createLitekeepClient({
  baseUrl: 'http://localhost:3000/api/v1/',
  headers: {
    authorization: `Bearer ${process.env.LITEKEEP_API_KEY}`,
  },
})

const { data, error } = await client.GET('/bookmarks/search', {
  params: {
    query: { q: 'typescript' },
  },
})
```

## Development

Regenerate types from the OpenAPI spec and build:

```sh
pnpm --filter @liteuni/litekeep-sdk run generate
pnpm --filter @liteuni/litekeep-sdk run build
```

## License

AGPL-3.0
