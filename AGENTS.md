# LiteKeep Project Overview

This document provides context about the LiteKeep monorepo for AI agents and contributors (`CLAUDE.md` and `GEMINI.md` symlink here).

## Stack

- **Web & Browser Extension:** Solid.js v2, Tailwind CSS v4, Vite (`apps/web`, `apps/browser-extension`)
- **API Server:** Standalone Hono v5 HTTP server with Better Auth (`apps/server`)
- **Core Services & DB:** Shared business logic (`packages/core`), Drizzle ORM on SQLite (`packages/db`), pluggable backends (`packages/plugins`), shared schemas & config (`packages/shared`)
- **Workers, CLI & MCP:** Background workers (`apps/workers`), `clerc` CLI (`apps/cli`), MCP server (`apps/mcp`)
- **API Contract & Tooling:** OpenAPI spec (`packages/open-api`), typed fetch SDK (`packages/sdk`), E2E suite (`packages/e2e_tests`), devenv, pnpm workspaces, oxfmt, oxlint (`@mzwing/oxc-config`), knip, Vitest 5, tsdown, Changesets

## Repository Structure

### Applications (`apps/`)

- `server`: Standalone Hono v5 server (`@liteuni/litekeep-server`) serving `/api/*`, `/.well-known/*`, and static frontend assets from `WEB_DIST_DIR` or `../web/dist`
- `web`: Solid.js v2 SPA (`@liteuni/litekeep-web`), built with Vite into `dist/`
- `workers`: Background queue workers (`@liteuni/litekeep-workers`) for crawling, inference, embeddings, search indexing, rules, RSS feeds, and backups
- `browser-extension`: Chrome/Firefox MV3 extension (`@liteuni/litekeep-browser-extension`) built with Solid.js v2 and `@crxjs/vite-plugin`
- `cli`: Publishable `clerc` CLI (`@liteuni/litekeep-cli`)
- `mcp`: Publishable MCP server (`@liteuni/litekeep-mcp`)

### Packages (`packages/`) & Tools (`tools/`)

- `shared`: Config, Zod schemas, search query parser, inference clients, import/export, shared helpers (`@liteuni/litekeep-shared`)
- `db`: SQLite schema, Drizzle migrations, and migration bundle (`@liteuni/litekeep-db`)
- `plugins`: Queue, asset store, search, vector store, and rate limit plugins (`@liteuni/litekeep-plugins`)
- `core`: Domain services, Better Auth & API key auth, email, storage, queues, metrics, tracing, rule engine (`@liteuni/litekeep-core`)
- `open-api`: OpenAPI 3.1 generator and committed spec (`@liteuni/litekeep-open-api`)
- `sdk`: TypeScript `openapi-fetch` client generated from the OpenAPI spec (`@liteuni/litekeep-sdk`)
- `e2e_tests`: Vitest + Playwright + Docker E2E test suite (`@liteuni/litekeep-e2e-tests`)
- `tools/seed-snapshot`: Seed snapshot generator and applier (`@liteuni/litekeep-seed-snapshot`)
- `tools/compare-models`: Tagging model comparison CLI (`@liteuni/litekeep-compare-models`)

## Development Workflow

Run toolchain commands inside `devenv`:

```sh
devenv shell -- pnpm <script>
```

Common root scripts:

- `pnpm build`: Build all workspace packages and apps
- `pnpm dev`: Run `server`, `web`, and `workers` in parallel
- `pnpm typecheck`: Typecheck Node config and all workspaces
- `pnpm lint` / `pnpm lint:fix`: Run oxlint across the repository
- `pnpm format` / `pnpm format:check`: Format or verify formatting with oxfmt
- `pnpm knip`: Detect unused files, exports, and dependencies
- `pnpm test`: Run Vitest unit tests across workspace projects
- `pnpm db:generate -- --name <change>` / `pnpm db:migrate` / `pnpm db:migrate:queue`: Generate or run SQLite migrations
- `pnpm dev:worktree`: Set up and run `workers`, `server`, and `web` on conflict-free ports; see `.agents/skills/dev-env/SKILL.md`

Filter any command to one package with `pnpm --filter @liteuni/litekeep-<pkg> run <script>`.

## Conventions

- Keep changes minimal and single-concern; fix root causes and remove dead code instead of adding workarounds.
- Keep `packages/open-api` and `packages/sdk` (`pnpm --filter @liteuni/litekeep-open-api run generate` and `pnpm --filter @liteuni/litekeep-sdk run generate`) in sync when API routes or schemas change.
- Design SQLite queries for multi-tenant scale with targeted lookups and indexes.
- Enforce role and ownership checks via `packages/core` auth/context helpers, and keep external services opt-in via environment variables.
- Follow TypeScript 7 (`erasableSyntaxOnly`, `verbatimModuleSyntax`, `strict`) and Solid.js v2 conventions (`solid-js` + `@solidjs/web`, never destructure `props`).
- Keep UI strings concise in `apps/web/src/i18n/en.json`.
- Verify real runtime behavior (tests, migrations, browser UI screenshots/interactions against seed data), not only typechecks.
