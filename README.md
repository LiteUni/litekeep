# LiteKeep

A karakeep fork, focusing on serverless. LiteKeep is a read-it-later bookmarking app for links, notes, images, and PDFs with full-text search, highlights, lists, RSS feeds, rules, and optional AI tagging and summarization, running on Cloudflare Workers (including the Free plan) with D1, R2, Queues, Browser Run, Vectorize, and Workers AI, as well as Vercel and Netlify.

## Usage

### Deploy to Cloudflare Workers

Create the required D1 database, R2 bucket, Queue, and optional Vectorize index (`768` dimensions for Workers AI's default `@cf/baai/bge-base-en-v1.5`), update [apps/worker/wrangler.jsonc](apps/worker/wrangler.jsonc), set `BETTER_AUTH_SECRET`, and deploy:

```sh
devenv shell -- pnpm --filter @liteuni/litekeep-worker exec wrangler vectorize create litekeep-vectors --dimensions=768 --metric=cosine
devenv shell -- pnpm --filter @liteuni/litekeep-web run build
devenv shell -- pnpm --filter @liteuni/litekeep-worker exec wrangler d1 migrations apply litekeep-db --remote
devenv shell -- pnpm --filter @liteuni/litekeep-worker exec wrangler deploy
```

Auth uses Web Crypto PBKDF2-SHA256, and browser crawling and screenshotting support Cloudflare Browser Run (`env.BROWSER`) or any external CDP service (`BROWSER_WEBSOCKET_URL` / `BROWSER_WEB_URL`).

Optional external env vars override Cloudflare bindings (see [providers.ts](packages/shared/src/config/providers.ts)):

- Database: `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN` (overrides `DB`)
- Storage: `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (overrides `ASSETS_BUCKET`)
- Queues: `QUEUE_HTTP_URL`, `QUEUE_AUTH_TOKEN`, `QUEUE_WEBHOOK_SECRET`, `QUEUE_HEADERS` (overrides `QUEUE`; delivers to `POST /api/internal/queue`)
- Optional services: `VECTOR_STORE_*` (`VECTORIZE`), `IMAGES_HTTP_URL` / `IMAGES_AUTH_TOKEN` (`IMAGES`), `REDIS_REST_*` (`RATE_LIMITER`)

### Deploy to Vercel or Netlify

LiteKeep also includes Vercel (`vercel.json`, `api/`, `apps/vercel`) and Netlify (`netlify.toml`, `apps/netlify`) deployments serving the same web UI and Hono API:

- **Vercel (Hobby):** connect the repo and set `BETTER_AUTH_SECRET`, `CRON_SECRET` (daily `0 0 * * *` cron calls `/api/internal/cron`), and a libSQL database (`TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` from Turso Marketplace or `LIBSQL_*`). `BLOB_READ_WRITE_TOKEN` enables Vercel Blob, Vercel Queues handles jobs (with `waitUntil` fallback locally), and `KV_REST_API_*` / `UPSTASH_REDIS_REST_*` / `QSTASH_TOKEN` are recognized automatically.
- **Netlify (Free):** connect the repo and set `BETTER_AUTH_SECRET` and a libSQL database (`TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` or `LIBSQL_*`). Netlify Blobs, Background Functions, and `@hourly`/`@daily` Scheduled Functions work without extra extensions, and `UPSTASH_REDIS_REST_*` / `QSTASH_TOKEN` are recognized automatically.

### Local Development

With [devenv](https://devenv.sh/) installed, build the web UI, apply local D1 migrations, start `wrangler dev`, and seed sample accounts in one command:

```sh
devenv shell -- pnpm dev:worktree
```

### CLI, MCP, and SDK

- `@liteuni/litekeep-cli` (`litekeep`) for terminal bookmark management
- `@liteuni/litekeep-mcp` (`litekeep-mcp`) for MCP-compatible AI assistants
- `@liteuni/litekeep-sdk` for TypeScript API integration

## Credits

LiteKeep is forked from and inspired by [Karakeep](https://github.com/karakeep-app/karakeep), with thanks to its authors and contributors for their work on the original project.

## License

AGPL-3.0
