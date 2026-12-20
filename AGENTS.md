# LiteKeep Project Overview

This document provides context about the LiteKeep monorepo for AI agents and contributors (`CLAUDE.md` and `GEMINI.md` symlink here).

## Stack

- **Web & Browser Extension:** Solid.js v2, Tailwind CSS v4, Vite (`apps/web`, `apps/browser-extension`)
- **Cloudflare Worker:** Hono v5 HTTP API, Better Auth, static SPA assets (`ASSETS`), Queue consumers, and Cron handlers (`apps/worker`)
- **Core Services & DB:** Shared business logic (`packages/core`), Drizzle ORM on Cloudflare D1 SQLite with FTS5 (`packages/db`), shared schemas & `LitekeepEnv` types (`packages/shared`)
- **CLI & MCP:** `clerc` CLI (`apps/cli`), MCP server (`apps/mcp`)
- **API Contract & Tooling:** OpenAPI spec (`packages/open-api`), typed fetch SDK (`packages/sdk`), devenv, pnpm workspaces, oxfmt, oxlint (`@mzwing/oxc-config`), knip, Vitest 5 with `@cloudflare/vitest-plugin`, Wrangler, tsdown, Changesets

## Repository Structure

### Applications (`apps/`)

- `worker`: Cloudflare Workers entrypoint (`@liteuni/litekeep-worker`, `minify: true`, queue consumer `max_batch_size: 1`) serving `/api/*` (including `POST /api/internal/queue` and `GET`/`POST /api/internal/cron` mounted ahead of session middleware), `/.well-known/*`, static frontend assets from `../web/dist`, Queue consumers, and Cron handlers using `@cloudflare/puppeteer` for `env.BROWSER` and external CDP endpoints (`BROWSER_WEBSOCKET_URL`, `BROWSER_WEB_URL`, `BROWSER_API_KEY`, `BROWSER_HEADERS`); exports `./jobs` for non-Cloudflare runtimes
- `vercel`: Vercel Functions adapter (`@liteuni/litekeep-vercel`, `@hono/vercel`, `@vercel/blob`, `@vercel/queue`, `@vercel/functions`), paired with root `api/index.ts`, `api/queue.ts`, and `vercel.json`
- `netlify`: Netlify Functions v2 adapter (`@liteuni/litekeep-netlify`, `@hono/netlify`, `@netlify/blobs`, `@netlify/functions`), paired with root `netlify.toml`
- `web`: Solid.js v2 SPA (`@liteuni/litekeep-web`), built with Vite into `dist/`
- `browser-extension`: Chrome/Firefox MV3 extension (`@liteuni/litekeep-browser-extension`) built with Solid.js v2 and `@crxjs/vite-plugin`
- `cli`: Publishable `clerc` CLI (`@liteuni/litekeep-cli`)
- `mcp`: Publishable MCP server (`@liteuni/litekeep-mcp`)

### Packages (`packages/`) & Tools (`tools/`)

- `shared`: Config (`768`-dim embedding default when Workers AI is active, `1536` otherwise; external CDP and `env.BROWSER` provider resolution), `LitekeepEnv` structural binding interfaces, Zod schemas, search query parser, `@xsai/*` / Workers AI inference clients (`isRemoteOnlyBindingError`), `gpt-tokenizer` chunked prompt truncation, import/export, shared helpers (`@liteuni/litekeep-shared`)
- `db`: SQLite/D1 Drizzle schema, migrations including `bookmarks_fts` FTS5, and `@libsql/client/web` adapter (`@liteuni/litekeep-db`)
- `core`: Domain services, Web Crypto PBKDF2-SHA256 password hashing (with lazy `bcryptjs` fallback for legacy hashes), auth helpers, email (`mimetext/browser` + `resend`), asset storage (`aws4fetch` + `fast-xml-parser` + `spark-md5` S3 / R2), image optimization (HTTP/Cloudflare Images), queue wrappers (HTTP/Cloudflare Queues), FTS5 search (libSQL/D1), vector search (`@qdrant/js-client-rest` + `uuid` / Vectorize), rate limiting (`@upstash/redis` + `@upstash/ratelimit` / Cloudflare), rule engine (`@liteuni/litekeep-core`)
- `open-api`: OpenAPI 3.1 generator and committed spec (`@liteuni/litekeep-open-api`)
- `sdk`: TypeScript `openapi-fetch` client generated from the OpenAPI spec (`@liteuni/litekeep-sdk`)
- `tools/seed`: HTTP seeder using `@liteuni/litekeep-sdk` for local development (`@liteuni/litekeep-seed`)
- `tools/compare-models`: Tagging model comparison CLI (`@liteuni/litekeep-compare-models`)

## Development Workflow

Run toolchain commands inside `devenv`:

```sh
devenv shell -- pnpm <script>
```

Common root scripts:

- `pnpm build`: Build all workspace packages and apps
- `pnpm dev`: Start local development
- `pnpm typecheck`: Typecheck Node config and all workspaces
- `pnpm lint` / `pnpm lint:fix`: Run oxlint across the repository
- `pnpm format` / `pnpm format:check`: Format or verify formatting with oxfmt
- `pnpm knip`: Detect unused files, exports, and dependencies
- `pnpm test`: Run Vitest unit tests across workspace projects (including `workerd` tests via `@cloudflare/vitest-plugin`)
- `pnpm db:generate -- --name <change>` / `pnpm db:migrate`: Generate or apply D1 migrations locally via Wrangler
- `pnpm seed`: Seed sample accounts and bookmarks against `LITEKEEP_URL` (default `http://127.0.0.1:8787`)
- `pnpm dev:worktree`: Build `apps/web`, apply local D1 migrations, boot `wrangler dev` on a conflict-free port, and seed; see `.agents/skills/dev-env/SKILL.md`

Filter any command to one package with `pnpm --filter @liteuni/litekeep-<pkg> run <script>`.

## Conventions

- Keep changes minimal and single-concern; fix root causes and remove dead code instead of adding workarounds.
- Keep `packages/open-api` and `packages/sdk` (`pnpm --filter @liteuni/litekeep-open-api run generate` and `pnpm --filter @liteuni/litekeep-sdk run generate`) in sync when API routes or schemas change.
- Design D1 queries for multi-tenant scale with targeted lookups and indexes. D1 does not support `db.transaction()` or synchronous `.run()`/`.all()`/`.get()`: read with `await`, then perform atomic multi-statement writes with `await ctx.db.batch([...])`.
- Keep `packages/shared`, `packages/core`, and `apps/worker` free of Node-only native/runtime dependencies so everything runs inside Cloudflare Workers (`workerd`).
- Thread `ctx.db` and `ctx.env` through services and enforce role and ownership checks via `packages/core` auth/context helpers; keep optional bindings (`BROWSER`, `AI`, `VECTORIZE`, `IMAGES`, `EMAIL`, `RATE_LIMITER`) and external provider env vars overriding Cloudflare bindings opt-in (`LIBSQL_URL`, `LIBSQL_AUTH_TOKEN`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `S3_*`, `QUEUE_HTTP_URL`, `QUEUE_AUTH_TOKEN`, `QUEUE_WEBHOOK_SECRET`, `QUEUE_HEADERS`, `QSTASH_URL`, `QSTASH_TOKEN`, `CRON_SECRET`, `VECTOR_STORE_URL`, `VECTOR_STORE_API_KEY`, `VECTOR_STORE_COLLECTION`, `IMAGES_HTTP_URL`, `IMAGES_AUTH_TOKEN`, `REDIS_REST_URL`, `REDIS_REST_TOKEN`, `UPSTASH_REDIS_REST_*`, `KV_REST_API_*`, and external CDP endpoints overriding `BROWSER`; schema and precedence live in `packages/shared/src/config/providers.ts`), and handle offline `isRemoteOnlyBindingError` failures in queue workers by clearing pending statuses instead of retrying.
- Cloudflare Workers supports `50 MB+` bundles across Free and Paid plans (keep `minify: true`), while Workers Free retains a `10 ms` per-invocation CPU budget (keep Web Crypto PBKDF2-SHA256 auth and edge-native dependencies; prefer `@qdrant/js-client-rest`'s browser bundle via wrangler/vitest alias so `undici` is excluded from `workerd`).
- Follow TypeScript 7 (`erasableSyntaxOnly`, `verbatimModuleSyntax`, `strict`) and Solid.js v2 conventions (`solid-js` + `@solidjs/web`, never destructure `props`).
- Keep UI strings concise in `apps/web/src/i18n/en.json`.
- Verify real runtime behavior (tests in `workerd`, migrations, `wrangler dev`, browser UI screenshots/interactions against seeded data), not only typechecks.
